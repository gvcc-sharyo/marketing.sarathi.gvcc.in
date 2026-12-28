import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MemoryExportStore } from '../src/audit/store.ts'
import { StandInFxSource } from '../src/triggers/fx.ts'
import { seedRun } from '@mkt/db/testing'
import {
  brandScopedRoutes,
  otherBrandFindings,
  ownBrandFindings,
  type ProbeRequest,
} from '../src/access/isolation-probes.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'
const SOME_USER = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b'

// Acceptance test 1: with a session for brand A, every operation refuses or returns nothing for brand B's
// records. It reads the route table, so a route added later is covered without anyone remembering to add it.
describe('no route under /brands/:brandId answers for a brand the person is not in', () => {
  let stack: Stack
  let brandA: string
  let brandB: string
  let admin: TestClient
  // A real content item in each brand, so a route that looks the item up is not answered 404 for a made-up id.
  const items = new Map<string, string>()
  // Likewise a real alert in each brand, for the acknowledgement route.
  const alerts = new Map<string, string>()
  const orders = new Map<string, string>()
  // And a paid one, for the invoice download: an order not yet paid has no invoice and answers 404.
  const paidOrders = new Map<string, string>()
  // And a real run in each brand, for the run detail route.
  const runs = new Map<string, string>()
  // And a real suggestion in each brand, for the decision route.
  const suggestions = new Map<string, string>()
  // And a real document in each brand, for the delete route.
  const documents = new Map<string, string>()
  // And a real agent question in each brand, for the answer route.
  const questions = new Map<string, string>()
  // And a real verified fact and safety rule in each brand, for the replace, retire and turn-off routes.
  const facts = new Map<string, string>()
  const slots = new Map<string, string>()
  const photos = new Map<string, string>()
  const finished = new Map<string, string>()
  // And a real website report in each brand, for the report routes.
  const reports = new Map<string, string>()
  // And an ask of the trend agent, for the idea routes.
  const ideas = new Map<string, string>()
  const estimates = new Map<string, string>()
  const capSuggestions = new Map<string, string>()
  const versions = new Map<string, string>()
  const rules = new Map<string, string>()

  beforeAll(async () => {
    // With the queue, so the job routes (declared only when the work engine is) are walked too.
    stack = await createStack({
      withQueue: true,
      daily: { fx: new StandInFxSource(83_000_000n), store: new MemoryExportStore() },
    })
    brandA = await addBrand(stack, 'brand-a')
    brandB = await addBrand(stack, 'brand-b')
    await addUser(stack, {
      email: 'admin@example.test',
      password: PASSWORD,
      role: 'brand_admin',
      brandId: brandA,
    })
    admin = (await enrolledClient(stack, 'admin@example.test', PASSWORD)).client
    for (const brand of [brandA, brandB]) {
      const made = await stack.db.admin.query(
        `insert into app.content_item (brand_id, kind) values ($1, 'social_post') returning id`,
        [brand],
      )
      items.set(brand, made.rows[0].id as string)
      // A version with a stored picture, a stored video and one other version, so the picture and video routes answer in the own brand.
      const version = await stack.db.admin.query(
        `with p as (
           select jsonb_build_object('kind', 'social_post', 'brand_id', $1::uuid::text, 'content_item_id', $2::uuid::text, 'assets', jsonb_build_array(jsonb_build_object('role', 'visual', 'sha256', 'sha256:' || repeat('b', 64), 'media_type', 'video/mp4')))::text as t)
         insert into app.content_version (brand_id, content_item_id, number, payload_canonical, hash, hash_scheme, provenance, created_by_kind)
         select $1::uuid, $2::uuid, 1, p.t, 'sha256:' || encode(sha256(convert_to(p.t, 'UTF8')), 'hex'), 'cv1',
                jsonb_build_object('pictureSha256', repeat('a', 64), 'visual', jsonb_build_object('video', true, 'videoSha256', repeat('b', 64)), 'alternatives',
                  jsonb_build_array(jsonb_build_object('photoId', null, 'variant',
                    jsonb_build_object('visual', jsonb_build_object('headline', 'Hello', 'subline', null))))),
                'system' from p returning id`,
        [brand, made.rows[0].id],
      )
      versions.set(brand, version.rows[0].id as string)
      // A first state, so the decision and posting routes find the version and answer with a rule, not a 404.
      await stack.db.admin.query(
        `insert into app.content_version_state (content_version_id, brand_id, state) values ($1, $2, 'draft')`,
        [version.rows[0].id, brand],
      )
      await stack.db.admin.query(
        `insert into app.post_picture (brand_id, sha256, svg) values ($1, repeat('a', 64), '<svg xmlns="http://www.w3.org/2000/svg"/>')`,
        [brand],
      )
      await stack.db.admin.query(
        `insert into app.post_video (brand_id, sha256, media_type, byte_length, bytes)
         values ($1, repeat('b', 64), 'video/mp4', 8, decode('0000001866747970', 'hex'))`,
        [brand],
      )
      const alert = await stack.db.admin.query(
        `insert into app.alert (brand_id, severity, kind) values ($1, 3, 'test') returning id`,
        [brand],
      )
      alerts.set(brand, alert.rows[0].id as string)
      const order = await stack.db.admin.query(
        `insert into app.checkout_order (brand_id, selection, subtotal_inr_micros, gst_percent, gst_inr_micros, total_inr_micros, provider, provider_order_id, created_by)
         values ($1, '{}', 1000000, 18, 180000, 1180000, 'stand_in', 'order_standin_' || gen_random_uuid(), (select id from auth."user" limit 1)) returning id`,
        [brand],
      )
      orders.set(brand, order.rows[0].id as string)
      const paid = await stack.db.admin.query(
        `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros, total_inr_micros, provider, provider_order_id, created_by, paid_at, invoice_no)
         values ($1, 'paid', '{}', 1000000, 18, 180000, 1180000, 'stand_in', 'order_standin_' || gen_random_uuid(), (select id from auth."user" limit 1), now(), 'T' || substr(gen_random_uuid()::text, 1, 12)) returning id`,
        [brand],
      )
      paidOrders.set(brand, paid.rows[0].id as string)
      const def = await stack.db.admin.query(
        "select id from app.agent_definition_version where agent = 'summary' and live",
      )
      runs.set(brand, await seedRun(stack.db, brand, def.rows[0].id as string))
      const suggestion = await stack.db.admin.query(
        `insert into app.suggestion (brand_id, step, key, proposed, why, confidence)
         values ($1, 'profile', 'tone', '"warm"', 'seen on the site', 'found') returning id`,
        [brand],
      )
      suggestions.set(brand, suggestion.rows[0].id as string)
      const document = await stack.db.admin.query(
        `insert into app.brand_document (brand_id, file_name, media_type, bytes, size_bytes, sha256, uploaded_by)
         values ($1, 'f.pdf', 'application/pdf', '\\x255044462d', 5, 'h', (select id from auth."user" limit 1))
         returning id`,
        [brand],
      )
      documents.set(brand, document.rows[0].id as string)
      const job = await stack.db.admin.query(
        `insert into app.job_input (job_id, brand_id, run_id, class, input, expected_result_type)
         values (gen_random_uuid(), $1, $2, 'production', '{}', 'test.asks') returning job_id`,
        [brand, runs.get(brand)],
      )
      await stack.db.admin.query('insert into app.job_control (job_id, brand_id) values ($1, $2)', [
        job.rows[0].job_id,
        brand,
      ])
      const question = await stack.db.admin.query(
        `insert into app.agent_question (brand_id, run_id, job_id, question, why)
         values ($1, $2, $3, 'Which city?', 'Two are named.') returning id`,
        [brand, runs.get(brand), job.rows[0].job_id],
      )
      questions.set(brand, question.rows[0].id as string)
      const fact = await stack.db.admin.query(
        `insert into app.verified_fact (brand_id, statement, fact_hash, source_ids, confirmed_by, review_date)
         values ($1, 'Open since 2019.', 'h', '{}', (select id from auth."user" limit 1), current_date + 30)
         returning id`,
        [brand],
      )
      facts.set(brand, fact.rows[0].id as string)
      const rule = await stack.db.admin.query(
        `insert into app.safety_rule (brand_id, kind, text, why, confirmed_by)
         values ($1, 'forbidden_word', 'cheap', 'Not us.', (select id from auth."user" limit 1)) returning id`,
        [brand],
      )
      rules.set(brand, rule.rows[0].id as string)
      const plan = await stack.db.admin.query(
        `insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-12-07', 'system') returning id`,
        [brand],
      )
      const slot = await stack.db.admin.query(
        `insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state)
         values ($1, $2, 'instagram', '2026-12-08', 'Care', 'Care one', 'planned') returning id`,
        [brand, plan.rows[0].id],
      )
      slots.set(brand, slot.rows[0].id as string)
      const photo = await stack.db.admin.query(
        `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
         values ($1, 'active', '\\x89504e47', 4, 'image/png', 800, 600, $2, 't', 'a', 's', 'uploaded') returning id`,
        [brand, brand.replaceAll('-', '').padEnd(64, '0')],
      )
      photos.set(brand, photo.rows[0].id as string)
      const report = await stack.db.admin.query(
        `insert into app.site_report (brand_id, state, site_url, business_name)
         values ($1, 'ready', 'https://example.com', 'Example') returning id`,
        [brand],
      )
      reports.set(brand, report.rows[0].id as string)
      const idea = await stack.db.admin.query(
        `insert into app.idea (brand_id, kind, request) values ($1, 'ideas', 'ten post ideas') returning id`,
        [brand],
      )
      ideas.set(brand, idea.rows[0].id as string)
      const estimate = await stack.db.admin.query(
        `insert into app.estimate (brand_id, idea_id, method, tool, title, detail, amount_inr_micros)
         values ($1, $2, 'canva', 'canva', 'A picture post', 'One finished picture', 1000000) returning id`,
        [brand, idea.rows[0].id],
      )
      estimates.set(brand, estimate.rows[0].id as string)
      const capSuggestion = await stack.db.admin.query(
        `insert into app.cap_suggestion (brand_id, from_platform, to_platform, amount_inr, reason)
         values ($1, 'meta', 'linkedin', 1000, 'LinkedIn is doing better') returning id`,
        [brand],
      )
      capSuggestions.set(brand, capSuggestion.rows[0].id as string)
      // A finished picture beside the photo: the photo routes read it too, and no brand reads another's.
      const finishedRow = await stack.db.admin.query(
        `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source, kind)
         values ($1, 'active', '\\x89504e47', 4, 'image/png', 1080, 1350, $2, 'finished', 'The words are in it', '', 'uploaded', 'finished') returning id`,
        [brand, brand.replaceAll('-', '').padEnd(63, '0') + '1'],
      )
      finished.set(brand, finishedRow.rows[0].id as string)
    }
  })
  afterAll(async () => stack?.close())

  const fill = (path: string, brand: string) =>
    path
      .replace(':brandId', brand)
      .replace(':itemId', items.get(brand) ?? SOME_USER)
      .replace(':alertId', alerts.get(brand) ?? SOME_USER)
      .replace('orders/:orderId/invoice', `orders/${paidOrders.get(brand) ?? SOME_USER}/invoice`)
      .replace(':orderId', orders.get(brand) ?? SOME_USER)
      .replace(':runId', runs.get(brand) ?? SOME_USER)
      // The ad-cap suggestions share the parameter name with the onboarding ones: name them first.
      .replace('cap-suggestions/:suggestionId', `cap-suggestions/${capSuggestions.get(brand) ?? SOME_USER}`)
      .replace(':estimateId', estimates.get(brand) ?? SOME_USER)
      .replace(':suggestionId', suggestions.get(brand) ?? SOME_USER)
      .replace(':documentId', documents.get(brand) ?? SOME_USER)
      .replace(':questionId', questions.get(brand) ?? SOME_USER)
      .replace(':factId', facts.get(brand) ?? SOME_USER)
      .replace(':ruleId', rules.get(brand) ?? SOME_USER)
      .replace(':slotId', slots.get(brand) ?? SOME_USER)
      .replace(':photoId', photos.get(brand) ?? SOME_USER)
      // A picture in the Content library is named by its photo id (the finished picture, which no photo route deletes).
      .replace(':fileId', finished.get(brand) ?? SOME_USER)
      .replace(':reportId', reports.get(brand) ?? SOME_USER)
      .replace(':ideaId', ideas.get(brand) ?? SOME_USER)
      .replace(':versionId', versions.get(brand) ?? SOME_USER)
      .replace(':index', '0')
      .replace(/:[a-zA-Z]+/g, SOME_USER)

  it('finds the brand-scoped routes, so the checks below cannot pass on an empty list', () => {
    const scoped = stack.core.routes.list().filter((r) => r.path.includes(':brandId'))
    expect(scoped.length).toBeGreaterThanOrEqual(5)
    expect(scoped.some((r) => r.path === '/brands/:brandId/jobs/dead')).toBe(true)
    for (const read of ['home', 'status', 'agents', 'runs', 'runs/:runId', 'model-calls/review', 'audit']) {
      expect(
        scoped.some((r) => r.method === 'get' && r.path === `/brands/:brandId/${read}`),
        read,
      ).toBe(true)
    }
    expect(scoped.some((r) => r.method === 'post' && r.path === '/brands/:brandId/audit/verify')).toBe(true)
    for (const [method, path] of [
      ['get', 'onboarding'],
      ['put', 'onboarding/intake'],
      ['post', 'onboarding/research'],
      ['post', 'onboarding/questionnaire'],
      ['get', 'onboarding/questionnaire'],
      ['put', 'onboarding/questionnaire/answers/:questionId'],
      ['post', 'onboarding/questionnaire/finish'],
      ['get', 'onboarding/agent-questions'],
      ['post', 'onboarding/agent-questions/:questionId/answer'],
      ['post', 'onboarding/facts-rules'],
      ['get', 'onboarding/facts-rules'],
      ['post', 'onboarding/facts'],
      ['post', 'onboarding/rules'],
      ['post', 'onboarding/facts/:factId/replace'],
      ['post', 'onboarding/facts/:factId/retire'],
      ['post', 'onboarding/rules/:ruleId/turn-off'],
      ['post', 'onboarding/brief-choices'],
      ['get', 'onboarding/brief-choices'],
      ['post', 'onboarding/brief'],
      ['post', 'onboarding/suggestions/:suggestionId/case'],
      ['post', 'onboarding/examples'],
    ] as const) {
      expect(
        scoped.some((r) => r.method === method && r.path === `/brands/:brandId/${path}`),
        path,
      ).toBe(true)
    }
  })

  // The probes are shared with the restore drill (apps/ops/src/restore-check.ts).
  const asAdmin: ProbeRequest = (method, path, body) => admin.request(method, path, { body })

  it('answers 404 to a member of brand A for every route when the path names brand B', async () => {
    const routes = brandScopedRoutes(stack.core.routes)
    expect(await otherBrandFindings(routes, asAdmin, (path) => fill(path, brandB), brandB)).toEqual([])
  })

  it('does not answer 404 for the same routes in the person’s own brand', async () => {
    const routes = brandScopedRoutes(stack.core.routes)
    expect(await ownBrandFindings(routes, asAdmin, (path) => fill(path, brandA))).toEqual([])
  })

  it('answers 401 with no session and 403 enrolment_required to someone not yet enrolled, for every such route', async () => {
    await addUser(stack, { email: 'new@example.test', password: PASSWORD, role: 'approver', brandId: brandA })
    const fresh = stack.newClient()
    await fresh.signIn('new@example.test', PASSWORD)
    for (const route of stack.core.routes.list().filter((r) => r.path.includes(':brandId'))) {
      const path = `/api/v1${fill(route.path, brandA)}`
      const none = await stack.newClient().request(route.method.toUpperCase(), path, {
        body: route.method === 'get' ? undefined : {},
        origin: 'https://app.example.test',
      })
      // The origin header is sent, so the request guard has no reason to refuse it: only the missing session.
      expect(none.status, `${route.method} ${route.path}`).toBe(401)
      const blocked = await fresh.request(route.method.toUpperCase(), path, {
        body: route.method === 'get' ? undefined : {},
      })
      expect(blocked.status, `${route.method} ${route.path}`).toBe(403)
      expect(blocked.json.error.code).toBe('enrolment_required')
    }
  })
})
