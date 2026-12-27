import { PayloadRejected } from '@mkt/canonical'
import type { PoolClient } from '@mkt/db'
import {
  AEO_RESULT,
  aeoAgainstInput,
  aeoJobInputSchema,
  aeoReplySchema,
  answerPayload,
  type AeoItem,
  type AeoStored,
} from '@mkt/shared'
import { AppError } from '../errors.ts'
import { staleCitation } from '../content/invalidate.ts'
import { answerChecks, failedChecks } from '../content/post-checks.ts'
import { createVersion, moveState, type VersionDeps } from '../content/versions.ts'
import type { ResultHandler, ResultHandlers } from '../jobs/results.ts'
import type { SettledHook, SettledHooks } from '../jobs/service.ts'
import { INTERNAL_MESSAGE, NOTHING_USABLE } from './service.ts'

// The answers agent's result becomes the month's batch. Each item that passes the same four checks as a post becomes a
// content item of kind answer_page waiting for approval; the others are turned away with a reason the owner can read.
// Nothing is published or changed on any site: an approved item is posted by the customer by hand.

const REASON_MAX = 400

const invalid = () =>
  new AppError(422, 'invalid_result', 'The answers result does not have the expected shape.')

// Writes one item as a content item awaiting approval. Inside a savepoint by the caller: a text the store refuses, or a
// fact that moved while it was being made, undoes everything written for the item.
class Unusable extends Error {}

async function writeItem(
  client: PoolClient,
  deps: VersionDeps,
  args: {
    brandId: string
    runId: string
    aeoId: string
    reportId: string
    month: string
    item: AeoItem
    facts: Map<string, { statement: string; factHash: string }>
    checks: ReturnType<typeof answerChecks>
  },
): Promise<{ itemId: string; versionId: string }> {
  const { brandId, item } = args
  const made = await client.query<{ id: string }>(
    `insert into app.content_item (brand_id, kind) values ($1, 'answer_page') returning id`,
    [brandId],
  )
  const itemId = made.rows[0]!.id
  const actor = { kind: 'agent' as const, runId: args.runId }
  const version = await createVersion(client, deps, {
    brandId,
    contentItemId: itemId,
    payload: answerPayload(item, {
      brandId,
      contentItemId: itemId,
      facts: item.factIds.map((id) => ({ id, factHash: args.facts.get(id)!.factHash })),
    }),
    createdBy: actor,
    provenance: {
      source: 'aeo',
      aeoId: args.aeoId,
      reportId: args.reportId,
      month: args.month,
      shape: item.shape,
      why: item.why,
      // The statements the item relies on, as they read when it was made (the payload keeps only ids and hashes).
      facts: item.factIds.map((id) => ({ id, statement: args.facts.get(id)!.statement })),
    },
  })
  await moveState(client, deps, version.versionId, 'in_checks', actor)
  for (const check of args.checks)
    await client.query(
      `insert into app.check_result (brand_id, content_version_id, check_name, kind, passed, detail)
       values ($1, $2, $3, 'blocking', $4, $5::jsonb)`,
      [brandId, version.versionId, check.name, check.passed, JSON.stringify({ reason: check.reason })],
    )
  // The facts are looked at once more, as an approval does: one that moved since the checks ran must not reach the inbox.
  if ((await staleCitation(client, brandId, version.versionId)) !== null)
    throw new Unusable('A fact it relies on changed while it was being made.')
  await moveState(client, deps, version.versionId, 'awaiting_approval', actor, 'checks_passed')
  return { itemId, versionId: version.versionId }
}

export function aeoResultHandler(deps: VersionDeps): ResultHandler {
  return async (client, ctx) => {
    const parsed = aeoReplySchema.safeParse(ctx.result)
    if (!parsed.success) throw invalid()
    const stored = await client.query<{ input: unknown }>(
      'select input from app.job_input where job_id = $1',
      [ctx.jobId],
    )
    const job = aeoJobInputSchema.safeParse(stored.rows[0]?.input)
    if (!job.success) throw invalid()
    // Checked again here (the worker's check is not trusted): a fact that was not given, a number or claim no fact holds,
    // a promise, a competitor named.
    if (aeoAgainstInput(parsed.data, job.data.input).length > 0) throw invalid()

    const batch = await client.query<{ id: string; report_id: string; month: Date }>(
      `select id, report_id, month from app.aeo_batch
        where brand_id = $1 and run_id = $2 and state = 'working' for update`,
      [ctx.brandId, ctx.runId],
    )
    const row = batch.rows[0]
    if (!row) return { ignored: 'batch_not_waiting' }
    const month = row.month.toISOString().slice(0, 10)

    const cited = [...new Set(parsed.data.items.flatMap((item) => item.factIds))]
    const factRows = await client.query<{ id: string; statement: string; fact_hash: string }>(
      `select id, statement, fact_hash from app.verified_fact
        where brand_id = $1 and status = 'active' and id = any($2::uuid[])`,
      [ctx.brandId, cited],
    )
    const facts = new Map(factRows.rows.map((f) => [f.id, { statement: f.statement, factHash: f.fact_hash }]))
    const rules = await client.query<{ kind: string; text: string }>(
      'select kind, text from app.safety_rule where brand_id = $1 and active',
      [ctx.brandId],
    )
    const context = { activeFactIds: new Set(facts.keys()), rules: rules.rows }

    const made: AeoStored['items'] = []
    const dropped: AeoStored['dropped'] = []
    for (const item of parsed.data.items) {
      const checks = answerChecks(item, context)
      const failed = failedChecks(checks)
      if (failed.length > 0) {
        dropped.push({
          title: item.title.slice(0, 120),
          reason: failed
            .map((c) => c.reason)
            .join(' ')
            .slice(0, REASON_MAX),
        })
        continue
      }
      await client.query('savepoint make_answer')
      try {
        const written = await writeItem(client, deps, {
          brandId: ctx.brandId,
          runId: ctx.runId,
          aeoId: row.id,
          reportId: row.report_id,
          month,
          item,
          facts,
          checks,
        })
        await client.query('release savepoint make_answer')
        made.push({ ...written, shape: item.shape, title: item.title.slice(0, 120) })
      } catch (error) {
        if (!(error instanceof PayloadRejected || error instanceof Unusable)) throw error
        await client.query('rollback to savepoint make_answer')
        await client.query('release savepoint make_answer')
        dropped.push({
          title: item.title.slice(0, 120),
          reason:
            error instanceof Unusable
              ? error.message
              : 'Its text could not be stored (a line break or a hidden character in a part that must be one line).',
        })
      }
    }

    const result: AeoStored = { items: made, tasks: parsed.data.tasks, needs: parsed.data.needs, dropped }
    // A month with nothing to show (every item turned away and no question to put) is a failed try, so the tick tries again.
    const empty = made.length === 0 && parsed.data.needs.length === 0
    if (empty) {
      await client.query(
        `update app.aeo_batch set state = 'failed', failure = $3, finished_at = now() where brand_id = $1 and id = $2`,
        [ctx.brandId, row.id, NOTHING_USABLE],
      )
    } else {
      await client.query(
        `update app.aeo_batch set state = 'ready', result = $3::jsonb, finished_at = now() where brand_id = $1 and id = $2`,
        [ctx.brandId, row.id, JSON.stringify(result)],
      )
    }
    await deps.audit.record(
      {
        action: empty ? 'aeo.failed' : 'aeo.ready',
        actor: null,
        actorKind: 'agent',
        brandId: ctx.brandId,
        subject: row.id,
        outcome: empty ? 'failure' : 'success',
        detail: {
          items: made.length,
          dropped: dropped.length,
          tasks: parsed.data.tasks.length,
          needs: parsed.data.needs.length,
        },
      },
      client,
    )
    return { aeoId: row.id, state: empty ? 'failed' : 'ready', items: made.length }
  }
}

// A job that died or was cancelled before it posted: the batch says so, in plain words, and the tick tries again.
export const aeoSettledHook: SettledHook = async (client, context) => {
  await client.query(
    `update app.aeo_batch
        set state = 'failed', failure = $3, finished_at = now()
      where brand_id = $1 and run_id = $2 and state = 'working'`,
    [context.brandId, context.runId, INTERNAL_MESSAGE],
  )
}

export function registerAeoHandlers(results: ResultHandlers, settled: SettledHooks, deps: VersionDeps): void {
  results.set(AEO_RESULT, aeoResultHandler(deps))
  settled.set(AEO_RESULT, aeoSettledHook)
}
