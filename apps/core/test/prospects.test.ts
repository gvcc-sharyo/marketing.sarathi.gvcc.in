import { agentFilesHash } from '@mkt/db'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { registerReportHandlers } from '../src/reports/results.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'
const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))

let stack: Stack
let owner: TestClient
let admin: TestClient
let customer: string
let prospectId: string
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const INPUT = {
  siteUrl: 'https://www.pros-co.example/',
  businessName: 'Pros Co',
  otherNames: [],
  competitors: [],
}

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('withQueue')
  registerReportHandlers(stack.jobs.results, stack.jobs.settled)
  customer = await addBrand(stack, 'real-customer')
  await q(`update app.brand set status = 'active' where id = $1`, [customer])
  await addUser(stack, { email: 'owner@pr.test', password: PASSWORD, platformOwner: true })
  await addUser(stack, { email: 'admin@pr.test', password: PASSWORD, role: 'brand_admin', brandId: customer })
  owner = (await enrolledClient(stack, 'owner@pr.test', PASSWORD)).client
  admin = (await enrolledClient(stack, 'admin@pr.test', PASSWORD)).client
  for (const agent of ['report_questions', 'report_probe', 'report_explain']) {
    await q(
      `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
       values ($1, 1, 'claude-sonnet-5-5', 'low', $2, true)`,
      [agent, agentFilesHash(dir(agent))],
    )
  }
  for (const agent of ['copywriter', 'creative_director']) {
    await q(
      `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
       values ($1, 1, 'claude-sonnet-5-5', 'low', 'x', true)`,
      [agent],
    )
  }
  await q(
    `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
     values ('claude-sonnet-5-5', current_date - 30, 4000000, 20000000, 200000, 5000000, 10000, 'test')`,
  )
}, 120_000)
afterAll(async () => stack?.close())

describe('prospects', () => {
  it('the owner adds one: a prospect brand named for its website, and the same site again is 409 prospect_exists', async () => {
    const made = await owner.request('POST', '/api/v1/prospects', {
      body: { siteUrl: INPUT.siteUrl, businessName: INPUT.businessName },
    })
    expect(made.status).toBe(201)
    prospectId = made.json.brandId
    const row = (await q('select slug, kind, name from app.brand where id = $1', [prospectId]))[0]
    expect(row).toEqual({ slug: 'pros-co-example', kind: 'prospect', name: 'Pros Co' })
    const again = await owner.request('POST', '/api/v1/prospects', {
      body: { siteUrl: 'https://pros-co.example/other', businessName: 'Pros Co again' },
    })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('prospect_exists')
    expect(again.json.error.details).toEqual({ brandId: prospectId })
  })

  it('only the platform owner adds, lists or closes prospects', async () => {
    const body = { siteUrl: 'https://x.example/', businessName: 'X' }
    expect((await admin.request('POST', '/api/v1/prospects', { body })).status).toBe(403)
    expect((await admin.request('GET', '/api/v1/prospects')).status).toBe(403)
    expect((await admin.request('POST', `/api/v1/brands/${prospectId}/prospect/close`)).status).toBe(404)
    expect(
      (await owner.request('POST', '/api/v1/prospects', { body: { siteUrl: 'ftp://x', businessName: 'X' } }))
        .status,
    ).toBe(400)
  })

  it('a prospect is in the prospects list and in no brand list; the brand admin sees only their own brand', async () => {
    const prospects = (await owner.request('GET', '/api/v1/prospects')).json.prospects
    expect(prospects.map((p: { brandId: string }) => p.brandId)).toContain(prospectId)
    const ownerBrands = (await owner.request('GET', '/api/v1/brands')).json.brands.map(
      (b: { id: string }) => b.id,
    )
    expect(ownerBrands).toContain(customer)
    expect(ownerBrands).not.toContain(prospectId)
    const adminBrands = (await admin.request('GET', '/api/v1/brands')).json.brands.map(
      (b: { id: string }) => b.id,
    )
    expect(adminBrands).toEqual([customer])
    expect((await admin.request('GET', `/api/v1/brands/${prospectId}/reports`)).status).toBe(404)
  })

  it('a report on a prospect shows its latest score in the list', async () => {
    const start = await owner.request('POST', `/api/v1/brands/${prospectId}/reports`, { body: INPUT })
    expect(start.status).toBe(201)
    let item = (await owner.request('GET', '/api/v1/prospects')).json.prospects.find(
      (p: { brandId: string }) => p.brandId === prospectId,
    )
    expect(item).toMatchObject({ siteUrl: INPUT.siteUrl, latestScore: null, latestAt: null, state: 'open' })
    const { rows } = await stack.db.admin.query('select run_id from app.site_report where id = $1', [
      start.json.reportId,
    ])
    const job = (await q('select job_id from app.job_input where run_id = $1', [rows[0].run_id]))[0]
      .job_id as string
    await q(`update pgboss.job set state = 'active', started_on = now() where id = $1`, [job])
    const { startAttempt, postResult } = await import('../src/jobs/service.ts')
    const { verifyAttemptToken } = await import('../src/jobs/token.ts')
    const jobs = stack.jobs!
    const started = await startAttempt(jobs, job, 'w1')
    if (started.finished || 'outcome' in started) throw new Error('unexpected')
    const check = verifyAttemptToken(
      jobs.attemptTokenSecret,
      started.token,
      Math.floor(jobs.now().getTime() / 1000),
    )
    if (!check.ok) throw new Error('token')
    await postResult(jobs, check.claims, {
      type: 'site_report.v1',
      result: {
        measurements: null,
        findings: [],
        score: 71,
        questions: [],
        probes: [],
        summary: null,
        partial: false,
        partialReasons: [],
        failure: null,
      },
    })
    item = (await owner.request('GET', '/api/v1/prospects')).json.prospects.find(
      (p: { brandId: string }) => p.brandId === prospectId,
    )
    expect(item.latestScore).toBe(71)
    expect(typeof item.latestAt).toBe('string')
  })

  it('the weekly plan never visits it, and planning one by hand is 409 no_brief', async () => {
    await q('update app.brand set auto_plan = true where id = $1', [prospectId])
    const ids = (await q('select app.brands_with_auto_plan() as id')).map((r) => r.id)
    expect(ids).not.toContain(prospectId)
    const res = await owner.request('POST', `/api/v1/brands/${prospectId}/content/plan`, { body: {} })
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('no_brief')
  })

  it('closing keeps its reports readable, takes it off the open state, and refuses a customer brand', async () => {
    expect((await owner.request('POST', `/api/v1/brands/${customer}/prospect/close`)).status).toBe(409)
    const closed = await owner.request('POST', `/api/v1/brands/${prospectId}/prospect/close`)
    expect(closed.status).toBe(204)
    const item = (await owner.request('GET', '/api/v1/prospects')).json.prospects.find(
      (p: { brandId: string }) => p.brandId === prospectId,
    )
    expect(item.state).toBe('closed')
    const list = (await owner.request('GET', `/api/v1/brands/${prospectId}/reports`)).json.reports
    expect(list).toHaveLength(1)
    expect(list[0].siteUrl).toBe(INPUT.siteUrl)
    // A closed prospect starts no new report.
    const again = await owner.request('POST', `/api/v1/brands/${prospectId}/reports`, { body: INPUT })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('brand_not_active')
  })

  it('a closed prospect is opened again when its website is added again', async () => {
    const again = await owner.request('POST', '/api/v1/prospects', {
      body: { siteUrl: INPUT.siteUrl, businessName: INPUT.businessName },
    })
    expect(again.status).toBe(201)
    expect(again.json.brandId).toBe(prospectId)
    const item = (await owner.request('GET', '/api/v1/prospects')).json.prospects.find(
      (p: { brandId: string }) => p.brandId === prospectId,
    )
    expect(item.state).toBe('open')
    const start = await owner.request('POST', `/api/v1/brands/${prospectId}/reports`, { body: INPUT })
    expect(start.json.error?.code).not.toBe('brand_not_active')
    const audited = await q(`select 1 from audit.log where chain_key = $1 and action = 'prospect.reopened'`, [
      prospectId,
    ])
    expect(audited).toHaveLength(1)
  })

  it('a prospect takes no users, and one that somehow has a member never shows in that member’s brands', async () => {
    const invite = await owner.request('POST', `/api/v1/brands/${prospectId}/users/invites`, {
      body: { email: 'new@pr.test', role: 'viewer' },
    })
    expect(invite.status).toBe(409)
    expect(invite.json.error.code).toBe('prospect_takes_no_users')
    await addUser(stack, { email: 'member@pr.test', password: PASSWORD, role: 'viewer', brandId: prospectId })
    const member = (await enrolledClient(stack, 'member@pr.test', PASSWORD)).client
    const brands = (await member.request('GET', '/api/v1/brands')).json.brands
    expect(brands).toEqual([])
  })
})
