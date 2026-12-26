import { withBrand, type Pool } from '@mkt/db'
import { reportInputSchema, type ReportInput } from '@mkt/shared'
import { isMonthlyCheckDayIst, monthStartIst } from '../content/plan-due.ts'
import { AppError } from '../errors.ts'
import { startReport, type ReportDeps } from './service.ts'

// The monthly website check: once a month, in the first week in India, the platform starts a fresh full report for
// every customer business that bought SEO or GEO (app.brands_with_monthly_check). It is not counted against anything
// the customer has, the customer cannot start one, and one business's refusal or failure never stops the others.
// Plain code: it decides nothing a person should decide.

// A report that failed this many times in a month is left alone until next month, so a site that cannot be read does
// not cost a try on every tick.
const MAX_FAILED_TRIES = 3

export interface MonthlyReportsResult {
  started: number
  alreadyDone: number
  skipped: { brandId: string; code: string }[]
}

type Plan = { done: true } | { done: false; input: ReportInput; questions: string[] | null; facts: string[] }

// What this month's check would be for one business, or that it has been done already.
async function planFor(pool: Pool, brandId: string, monthStart: Date): Promise<Plan> {
  return withBrand(pool, brandId, async (client) => {
    const month = await client.query<{ state: string }>(
      `select state from app.site_report where brand_id = $1 and source = 'monthly' and created_at >= $2`,
      [brandId, monthStart],
    )
    if (month.rows.some((r) => r.state !== 'failed')) return { done: true }
    if (month.rows.length >= MAX_FAILED_TRIES) {
      throw new AppError(409, 'keeps_failing', 'This month’s check failed several times.')
    }
    const brand = await client.query<{ name: string; site_url: string | null }>(
      'select name, site_url from app.brand where id = $1',
      [brandId],
    )
    // The last finished report carries what the owner chose for this business: names, place, competitors and the
    // questions. Reusing the questions keeps the AI answers comparable from one month to the next.
    const last = await client.query<{
      site_url: string
      business_name: string
      other_names: string[]
      place: string | null
      competitors: string[]
      questions: string[] | null
    }>(
      `select site_url, business_name, other_names, place, competitors, questions from app.site_report
        where brand_id = $1 and state = 'ready' order by created_at desc, id desc limit 1`,
      [brandId],
    )
    const before = last.rows[0]
    const siteUrl = brand.rows[0]?.site_url ?? before?.site_url
    if (!siteUrl) throw new AppError(409, 'no_site', 'This business has no website address on record.')
    const input = reportInputSchema.safeParse({
      siteUrl,
      businessName: before?.business_name ?? brand.rows[0]?.name,
      otherNames: before?.other_names ?? [],
      place: before?.place ?? undefined,
      competitors: before?.competitors ?? [],
    })
    if (!input.success) throw new AppError(409, 'no_site', 'The website address on record is not usable.')
    const questions = before?.questions && before.questions.length > 0 ? before.questions : null
    // Only needed when the writer must make the questions, and then only if the site gives it no text to read.
    const facts = questions
      ? []
      : (
          await client.query<{ statement: string }>(
            `select statement from app.verified_fact where brand_id = $1 and status = 'active'
              order by confirmed_at desc, id limit 10`,
            [brandId],
          )
        ).rows.map((r) => r.statement.slice(0, 300))
    return { done: false, input: input.data, questions, facts }
  })
}

export async function monthlyReportsDue(pool: Pool, deps: ReportDeps): Promise<MonthlyReportsResult> {
  const result: MonthlyReportsResult = { started: 0, alreadyDone: 0, skipped: [] }
  const now = deps.now()
  if (!isMonthlyCheckDayIst(now)) return result
  const monthStart = monthStartIst(now)
  const brands = await pool.query<{ id: string }>('select app.brands_with_monthly_check() as id')
  for (const { id: brandId } of brands.rows) {
    try {
      const plan = await planFor(pool, brandId, monthStart)
      if (plan.done) {
        result.alreadyDone += 1
        continue
      }
      await startReport(pool, deps, brandId, null, plan.input, {
        source: 'monthly',
        ...(plan.questions ? { questions: plan.questions } : {}),
        facts: plan.facts,
      })
      result.started += 1
    } catch (error) {
      result.skipped.push({ brandId, code: error instanceof AppError ? error.code : 'failed' })
    }
  }
  return result
}
