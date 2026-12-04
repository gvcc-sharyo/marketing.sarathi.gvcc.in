import { agentFilesHash } from '@mkt/db'
import {
  PASS_MARK,
  type CopywriterInput,
  type CopywriterResult,
  type CreativeDirectorInput,
  type CreativeDirectorResult,
  type PostVariant,
} from '@mkt/shared'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import { registerContentHandlers } from '../src/agents/register.ts'
import { postResult } from '../src/jobs/service.ts'
import { briefWorld, type BriefWorld, type MadeBrief } from './brief-support.ts'
import { claim } from './summary-support.ts'

// Shared by the M13 content tests: the brief world plus the two content agents' live releases and handlers, and
// the steps that bring a brand to an approved brief and play the worker's replies.

export const WEEK = '2026-12-07'
// The clock the content tests run on: a Friday in India, the week before WEEK, so a planned week is never "in the
// past" whenever the suite runs.
export const TEST_NOW = new Date('2026-12-04T05:00:00Z')
export const COPYWRITER = 'copywriter.v1'
export const DIRECTOR = 'creative_director.v1'

const dir = (agent: string) => fileURLToPath(new URL(`../../../agents/${agent}`, import.meta.url))

export interface ContentWorld extends BriefWorld {
  // A brand whose strategy brief is approved by the owner (3 posts a week on Instagram), citing its one fact.
  approvedBrief(opts?: { team?: boolean }): Promise<MadeBrief>
  jobsOf(brandId: string, type: string): Promise<{ jobId: string; input: unknown; finished: boolean }[]>
  reply(jobId: string, type: string, result: unknown): Promise<unknown>
  slots(brandId: string): Promise<
    {
      id: string
      state: string
      reason: string | null
      attempt: number
      drafts: PostVariant[] | null
      content_item_id: string | null
      job_id: string | null
      channel: string
      day: string
      theme: string
      topic: string
    }[]
  >
  addFact(brandId: string, statement: string): Promise<string>
  addRule(brandId: string, kind: string, text: string): Promise<void>
}

export async function contentWorld(tag: string): Promise<ContentWorld> {
  const w = await briefWorld(tag)
  w.jobs.now = () => TEST_NOW
  registerContentHandlers(w.jobs.results, w.jobs.settled, w.jobs)
  for (const agent of ['copywriter', 'creative_director'])
    await w.q(
      `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
       values ($1, 1, 'claude-sonnet-5-5', 'medium', $2, true)`,
      [agent, agentFilesHash(dir(agent))],
    )
  return {
    ...w,
    async approvedBrief(opts) {
      const made = await w.withBrief(opts)
      const approved = await w.owner.request(
        'POST',
        w.contentApi(made.brandId, `/${made.itemId}/versions/${made.versionId}/approve`),
        { body: { hash: made.hash, hash_scheme: 'cv1' } },
      )
      expect(approved.status, JSON.stringify(approved.json)).toBe(201)
      return { ...made, state: 'approved' }
    },
    async jobsOf(brandId, type) {
      const rows = await w.q(
        `select job_id, input, finished_at is not null as finished from app.job_input
          where brand_id = $1 and expected_result_type = $2 order by created_at, job_id`,
        [brandId, type],
      )
      return rows.map((r) => ({ jobId: r.job_id as string, input: r.input, finished: r.finished as boolean }))
    },
    async reply(jobId, type, result) {
      return postResult(w.jobs, await claim(w.stack, w.jobs, jobId), { type, result })
    },
    slots: (brandId) =>
      w.q(
        `select id, state, reason, attempt, drafts, content_item_id, job_id, channel, day::text as day, theme, topic
           from app.content_plan_slot where brand_id = $1 order by day, channel, topic`,
        [brandId],
      ),
    async addFact(brandId, statement) {
      const day = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
      const reply = await w.owner.request('POST', w.api(brandId, '/facts'), {
        body: { statement, reviewDate: day },
      })
      expect(reply.status, JSON.stringify(reply.json)).toBe(200)
      return reply.json.factId as string
    },
    async addRule(brandId, kind, text) {
      await w.q(
        `insert into app.safety_rule (brand_id, kind, text, why, confirmed_by)
         values ($1, $2::app.safety_rule_kind, $3, 'The owner said so.', $4)`,
        [brandId, kind, text, w.ownerId],
      )
    },
  }
}

export const variant = (factIds: string[], over: Partial<PostVariant> = {}): PostVariant => ({
  caption: 'Open since 2019, and still coating cars with care.',
  hashtags: ['ceramic'],
  callToAction: 'Book a fitting',
  factIds,
  visual: { headline: 'Open since 2019', subline: 'Care for your car' },
  ...over,
})

export const written = (...variants: PostVariant[]): CopywriterResult => ({ variants, ask: null })

const scores = (n: number) => ({
  brandVoice: n,
  clarity: n,
  originality: n,
  fitForPlatform: n,
  callToAction: n,
  visualQuality: n,
})
// One review per variant: variant 0 scores `top`, the others 4.
export const reviewed = (count: number, winner: number | null, top = 5): CreativeDirectorResult => ({
  reviews: Array.from({ length: count }, (_, index) => ({
    index,
    scores: scores(index === 0 ? top : Math.max(PASS_MARK, 4)),
    unsupportedWording: false,
    unsafe: false,
    extraCallToAction: false,
    note: `Note on variant ${index}.`,
  })),
  winner,
  reason: winner === null ? 'None is strong enough.' : 'The first is the clearest.',
})

export type { CopywriterInput, CreativeDirectorInput }
