import { monthSummary, weekSummaries } from '../reports/month-summary.ts'
import { renderMonthPdf } from '../reports/pdf.ts'
import { indiaDate } from '../payments/pricing.ts'
import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import { grantFor } from '../access/permissions.ts'
import type { RouteTable } from '../access/routes.ts'
import { awaitingApproval, money, monthStart, type Money } from '../agents/reads.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'
import { creditView, hasBoughtCredit, readCredit, type CreditView } from '../spending/credit.ts'
import { alertsOfMonth, limitRows, monthBounds, monthKey } from '../spending/ledger.ts'
import {
  adsTotal,
  expectedByEnd,
  limitsFor,
  settingRow,
  settingsOf,
  usedIn,
  type SpendSettings,
  type Used,
} from '../spending/limits.ts'
import { visibleBrands } from './brands.ts'

// What a self-serve customer sees of their businesses: the services bought, the businesses of the account
// and what the agents' work cost (R204 to R207).

// What this month has used of the overall limit; null when nothing with a limit was bought.
async function limitUsedOf(
  client: PoolClient,
  brandId: string,
  now: Date,
): Promise<{ usedInrMicros: string; limitInr: number } | null> {
  const limits = await limitsFor(client, brandId)
  if (!limits?.overall) return null
  const { from, to } = monthBounds(now)
  const overall = limitRows(limits, await usedIn(client, brandId, from, to)).find((r) => r.key === 'overall')
  return overall ? { usedInrMicros: overall.usedInrMicros.toString(), limitInr: overall.limitInr } : null
}

export interface CustomerRouteDeps {
  pool: Pool
  now: () => Date
  audit: AuditSink
}

const brandParams = z.strictObject({ brandId: z.uuid() })

export interface ServiceView {
  key: string
  name: string
  plain: string
  state: 'setting_up' | 'working' | 'paused' | 'ended'
  paused: boolean
  periodStart: string | null
  periodEnd: string | null
  monthlyFeeInrMicros: string | null
}

async function brandStopped(client: PoolClient, brandId: string): Promise<boolean> {
  const { rows } = await client.query(
    `select 1 from app.kill_switch where brand_id = $1 and active and scope = 'brand' limit 1`,
    [brandId],
  )
  return rows.length > 0
}

// Fees are money: only those who may see spending (edit_profile) get them.
export async function listServices(
  client: PoolClient,
  brandId: string,
  seesMoney: boolean,
): Promise<ServiceView[]> {
  const stopped = await brandStopped(client, brandId)
  const { rows } = await client.query<{
    key: string
    name: string
    plain: string
    state: ServiceView['state']
    period_start: string | null
    period_end: string | null
    fee: string | null
  }>(
    `select s.key, s.name, s.plain, b.state,
            to_char(b.period_start, 'YYYY-MM-DD') as period_start,
            to_char(b.period_end, 'YYYY-MM-DD') as period_end,
            b.monthly_fee_inr_micros::text as fee
       from app.brand_service b join app.service s on s.key = b.service_key
      where b.brand_id = $1
      order by s.sort`,
    [brandId],
  )
  return rows.map((r) => ({
    key: r.key,
    name: r.name,
    plain: r.plain,
    state: r.state,
    paused: stopped || r.state === 'paused',
    periodStart: r.period_start,
    periodEnd: r.period_end,
    monthlyFeeInrMicros: seesMoney ? r.fee : null,
  }))
}

const serviceBody = z.strictObject({
  services: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(40),
        state: z.enum(['setting_up', 'working', 'paused', 'ended']).optional(),
        periodStart: z.iso.date().optional(),
        periodEnd: z.iso.date().optional(),
        monthlyFeeInrMicros: z
          .string()
          .regex(/^\d{1,15}$/)
          .optional(),
      }),
    )
    .min(1)
    .max(20),
})

const spendingQuery = z.strictObject({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
})

export interface SpendingView {
  month: string
  from: string
  to: string
  agentWork: { total: Money; byAgent: Array<{ agent: string; cost: Money }> }
  fee: { monthlyInrMicros: string | null; periodStart: string | null; periodEnd: string | null }
  // The limits in force with what has been used against each (nothing yet: no AI tool or ad is run), and what the
  // customer chose about alerts and about what happens at a limit. Null limits: nothing bought yet.
  // `expectedInrMicros` is where the month ends up at today's pace.
  limits: {
    ai: { limitInr: number; usedInrMicros: string; expectedInrMicros: string } | null
    ads: Array<{ platform: string; limitInr: number; usedInrMicros: string; expectedInrMicros: string }>
    overall: { limitInr: number; usedInrMicros: string; expectedInrMicros: string; chosen: boolean } | null
  } | null
  // What was spent in the month, by tool or platform, and the limit alerts already told this month.
  credit: CreditView | null
  spent: Array<{ kind: 'ai' | 'ads'; source: string; usedInrMicros: string }>
  alerts: Array<{ kind: string; limit: string; at: string }>
  settings: SpendSettings
  // The first day of the next month: when what has been used starts again from nothing.
  resetsOn: string
}

export async function spendingFor(
  client: PoolClient,
  brandId: string,
  monthParam: string | undefined,
  now: Date,
): Promise<SpendingView> {
  const from = monthParam
    ? new Date(Date.UTC(Number(monthParam.slice(0, 4)), Number(monthParam.slice(5, 7)) - 1, 1))
    : monthStart(now)
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))
  const { rows } = await client.query<{ agent: string; usd: string; inr: string }>(
    `select agent, sum(usd_micros)::text as usd, sum(inr_micros)::text as inr
       from app.cost_ledger where brand_id = $1 and at >= $2 and at < $3
      group by agent order by agent`,
    [brandId, from, to],
  )
  const total = await client.query<{ usd: string | null; inr: string | null }>(
    `select sum(usd_micros)::text as usd, sum(inr_micros)::text as inr
       from app.cost_ledger where brand_id = $1 and at >= $2 and at < $3`,
    [brandId, from, to],
  )
  const fee = await client.query<{ fee: string | null; ps: string | null; pe: string | null }>(
    `select sum(monthly_fee_inr_micros)::text as fee,
            to_char(min(period_start), 'YYYY-MM-DD') as ps, to_char(max(period_end), 'YYYY-MM-DD') as pe
       from app.brand_service where brand_id = $1 and state <> 'ended'`,
    [brandId],
  )
  const used = await usedIn(client, brandId, from, to)
  return {
    month: `${from.getUTCFullYear()}-${String(from.getUTCMonth() + 1).padStart(2, '0')}`,
    from: from.toISOString(),
    to: to.toISOString(),
    agentWork: {
      total: money(total.rows[0]?.usd ?? null, total.rows[0]?.inr ?? null),
      byAgent: rows.map((r) => ({ agent: r.agent, cost: money(r.usd, r.inr) })),
    },
    fee: {
      monthlyInrMicros: fee.rows[0]?.fee ?? null,
      periodStart: fee.rows[0]?.ps ?? null,
      periodEnd: fee.rows[0]?.pe ?? null,
    },
    limits: await limitsView(client, brandId, used, from, to, now),
    // What is left of the prepaid AI credit, today, whichever month is shown; null when no AI content was bought.
    credit: (await limitsFor(client, brandId))?.ai
      ? creditView(await readCredit(client, brandId, now))
      : null,
    spent: used.bySource.map((r) => ({
      kind: r.kind,
      source: r.source,
      usedInrMicros: r.inrMicros.toString(),
    })),
    alerts: await alertsOfMonth(client, brandId, monthKey(from)),
    settings: settingsOf(await settingRow(client, brandId)),
    resetsOn: to.toISOString().slice(0, 10),
  }
}

async function limitsView(
  client: PoolClient,
  brandId: string,
  used: Used,
  from: Date,
  to: Date,
  now: Date,
): Promise<SpendingView['limits']> {
  const limits = await limitsFor(client, brandId)
  if (limits === null) return null
  const adsUsed = (platform: string) => used.adsInrMicros.get(platform) ?? 0n
  const both = used.aiInrMicros + adsTotal(used)
  const pace = (u: bigint) => expectedByEnd(u, from, to, now).toString()
  return {
    ai: limits.ai
      ? {
          limitInr: limits.ai.limitInr,
          usedInrMicros: used.aiInrMicros.toString(),
          expectedInrMicros: pace(used.aiInrMicros),
        }
      : null,
    ads: limits.ads.map((a) => ({
      platform: a.platform,
      limitInr: a.limitInr,
      usedInrMicros: adsUsed(a.platform).toString(),
      expectedInrMicros: pace(adsUsed(a.platform)),
    })),
    overall: limits.overall
      ? {
          limitInr: limits.overall.limitInr,
          usedInrMicros: both.toString(),
          expectedInrMicros: pace(both),
          chosen: limits.overall.chosen,
        }
      : null,
  }
}

export function registerCustomerRoutes(table: RouteTable, deps: CustomerRouteDeps): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/services',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The services this business has bought, in catalogue order, with their state',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { brandId, actor } = brandContextOf(res)
        const seesMoney = Boolean(grantFor(actor, 'edit_profile'))
        res.json(
          await withBrand(deps.pool, brandId, async (client) => ({
            items: await listServices(client, brandId, seesMoney),
            // What is left of the prepaid AI credit; null when none was ever paid for, or to those who see no money.
            aiCreditInrMicros:
              seesMoney && (await hasBoughtCredit(client, brandId))
                ? String((await readCredit(client, brandId, deps.now())).balanceInrMicros)
                : null,
            // True once the questionnaire was finished: the services are then no longer waiting on the customer.
            questionnaireFinished: (
              await client.query<{ done: boolean }>(
                `select exists (select 1 from app.questionnaire where brand_id = $1 and finished_at is not null) as done`,
                [brandId],
              )
            ).rows[0]!.done,
          })),
        )
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/services',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary: 'Set services on a business (the owner now; checkout will do it once a customer has paid)',
    handlers: [
      validate({ params: brandParams, body: serviceBody }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { body } = inputOf<{ body: z.infer<typeof serviceBody> }>(res)
        const known = await deps.pool.query<{ key: string }>('select key from app.service')
        const keys = new Set(known.rows.map((r) => r.key))
        const unknown = body.services.find((s) => !keys.has(s.key))
        if (unknown) throw new AppError(422, 'unknown_service', `There is no service called ${unknown.key}.`)
        await withBrand(deps.pool, brandId, async (client) => {
          for (const s of body.services) {
            await client.query(
              `insert into app.brand_service (brand_id, service_key, state, period_start, period_end, monthly_fee_inr_micros)
               values ($1, $2, coalesce($3, 'setting_up'), $4, $5, $6)
               on conflict (brand_id, service_key) do update set
                 state = coalesce($3, app.brand_service.state),
                 period_start = coalesce($4, app.brand_service.period_start),
                 period_end = coalesce($5, app.brand_service.period_end),
                 monthly_fee_inr_micros = coalesce($6, app.brand_service.monthly_fee_inr_micros)`,
              [
                brandId,
                s.key,
                s.state ?? null,
                s.periodStart ?? null,
                s.periodEnd ?? null,
                s.monthlyFeeInrMicros ?? null,
              ],
            )
          }
          await deps.audit.record(
            {
              action: 'brand.services_set',
              actor: principalOf(res).userId,
              brandId,
              subject: brandId,
              outcome: 'success',
              detail: { services: body.services.map((s) => s.key) },
            },
            client,
          )
        })
        res.json({ ok: true })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/account/businesses',
    access: { kind: 'enrolled' },
    summary:
      'The businesses of the signed-in account, each with what waits, what is stopped and this month’s cost',
    handlers: [
      async (_req, res) => {
        const principal = principalOf(res)
        const brands = (await visibleBrands(deps.pool, principal)).filter(
          (b) => b.role !== 'platform_owner' || b.selfServe,
        )
        const now = deps.now()
        const items = []
        for (const b of brands) {
          const actor = b.role as Parameters<typeof grantFor>[0]
          const detail = await withBrand(deps.pool, b.id, async (client) => {
            const services = await client.query<{ key: string }>(
              `select s.key from app.brand_service x join app.service s on s.key = x.service_key
                where x.brand_id = $1 and x.state <> 'ended' order by s.sort`,
              [b.id],
            )
            // The next day a paid month runs out; where all have run out, the day the last one did.
            const paid = await client.query<{ day: string | null }>(
              `select coalesce(min(period_end) filter (where period_end >= $2::date), max(period_end))::text as day
                 from app.brand_service where brand_id = $1 and state <> 'ended'`,
              [b.id, indiaDate(now)],
            )
            const seesMoney = Boolean(grantFor(actor, 'edit_profile'))
            const cost = seesMoney
              ? await client.query<{ usd: string | null; inr: string | null }>(
                  `select sum(usd_micros)::text as usd, sum(inr_micros)::text as inr
                     from app.cost_ledger where brand_id = $1 and at >= $2`,
                  [b.id, monthStart(now)],
                )
              : null
            return {
              services: services.rows.map((r) => r.key),
              stopped: await brandStopped(client, b.id),
              waitingForYou: grantFor(actor, 'approve_content')
                ? (await awaitingApproval(client, b.id)).awaitingApproval
                : 0,
              costThisMonth: cost ? money(cost.rows[0]?.usd ?? null, cost.rows[0]?.inr ?? null) : null,
              paidUntil: paid.rows[0]?.day ?? null,
              limitUsed: seesMoney ? await limitUsedOf(client, b.id, now) : null,
            }
          })
          items.push({
            id: b.id,
            name: b.name,
            slug: b.slug,
            status: b.status,
            role: b.role,
            selfServe: b.selfServe,
            ...detail,
          })
        }
        res.json({ items })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/month-summary',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'One month in figures: posts, decisions, the website check and the renewal date',
    handlers: [
      validate({ params: brandParams, query: spendingQuery }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { query } = inputOf<{ query: z.infer<typeof spendingQuery> }>(res)
        res.json(
          await withBrand(deps.pool, brandId, (client) =>
            monthSummary(client, brandId, query.month, deps.now()),
          ),
        )
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/month-summary/pdf',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The month in figures as a PDF to download',
    handlers: [
      validate({ params: brandParams, query: spendingQuery }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { query } = inputOf<{ query: z.infer<typeof spendingQuery> }>(res)
        const input = await withBrand(deps.pool, brandId, async (client) => {
          const summary = await monthSummary(client, brandId, query.month, deps.now())
          const { rows } = await client.query<{ name: string }>('select name from app.brand where id = $1', [
            brandId,
          ])
          return { ...summary, businessName: rows[0]?.name ?? '' }
        })
        const bytes = await renderMonthPdf(input, deps.now())
        res.status(200)
        res.set({
          'content-type': 'application/pdf',
          'content-disposition': `attachment; filename="monthly-report-${input.month}.pdf"`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(Buffer.from(bytes))
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/week-summaries',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The last six weeks in figures: posts planned and published, and approvals',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        res.json({
          weeks: await withBrand(deps.pool, brandId, (client) => weekSummaries(client, brandId, deps.now())),
        })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/spending',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'What the agents’ work cost this month, per agent, and the fee for the services',
    handlers: [
      validate({ params: brandParams, query: spendingQuery }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { query } = inputOf<{ query: z.infer<typeof spendingQuery> }>(res)
        res.json(
          await withBrand(deps.pool, brandId, (client) =>
            spendingFor(client, brandId, query.month, deps.now()),
          ),
        )
      },
    ],
  })
}
