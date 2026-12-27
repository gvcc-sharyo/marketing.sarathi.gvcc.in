import type { Pool } from '@mkt/db'
import { questionListSchema, reportInputSchema, progressSchema } from '@mkt/shared'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { claimsOf } from '../access/worker-auth.ts'
import { principalOf } from '../auth/session.ts'
import type { JobsDeps } from '../jobs/service.ts'
import { renderReportPdf } from '../reports/pdf.ts'
import { AppError } from '../errors.ts'
import { closeProspect, createProspect, listProspects } from '../reports/prospects.ts'
import { listReports, readReport, recordProgress, startReport, type ReportDeps } from '../reports/service.ts'
import { inputOf, validate } from '../validate.ts'

const brandParams = z.strictObject({ brandId: z.uuid() })
const reportParams = z.strictObject({ brandId: z.uuid(), reportId: z.uuid() })
const rerunBody = z.strictObject({ questions: questionListSchema })
const prospectBody = z.strictObject({
  siteUrl: reportInputSchema.shape.siteUrl,
  businessName: reportInputSchema.shape.businessName,
})
const progressBody = progressSchema.extend({ reportId: z.uuid() }).strict()
const jobParams = z.strictObject({ jobId: z.uuid() })

// The website report: the owner starts it (it spends money), a brand's people read it. Prospects are brands of
// kind 'prospect', listed and closed only by the platform owner.
export function registerReportRoutes(table: RouteTable, deps: ReportDeps & { pool: Pool }): void {
  table.add({
    method: 'post',
    path: '/brands/:brandId/reports',
    access: { kind: 'permission', permission: 'see_other_brands' },
    summary: 'Start a website report on a brand',
    handlers: [
      validate({ params: brandParams, body: reportInputSchema }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof reportInputSchema> }>(res)
        const started = await startReport(
          deps.pool,
          deps,
          brandContextOf(res).brandId,
          { userId: principalOf(res).userId },
          body,
        )
        res.status(201).json(started)
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/reports/:reportId/rerun',
    access: { kind: 'permission', permission: 'see_other_brands' },
    summary: 'Ask the AI assistant a new list of questions about the same reading of the site',
    handlers: [
      validate({ params: reportParams, body: rerunBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof reportParams>
          body: z.infer<typeof rerunBody>
        }>(res)
        const brandId = brandContextOf(res).brandId
        const original = await readReport(deps.pool, brandId, params.reportId, false)
        const input = {
          siteUrl: original.siteUrl,
          businessName: original.businessName,
          otherNames: original.otherNames,
          place: original.place ?? undefined,
          competitors: original.competitors,
        }
        const started = await startReport(
          deps.pool,
          deps,
          brandId,
          { userId: principalOf(res).userId },
          input,
          { rerunOf: params.reportId, questions: body.questions },
        )
        res.status(201).json(started)
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/reports',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The brand’s website reports, newest first',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json({ reports: await listReports(deps.pool, brandContextOf(res).brandId) })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/reports/:reportId',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'One website report; the cost and the Gemini answers are shown to the platform owner only',
    handlers: [
      validate({ params: reportParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof reportParams> }>(res)
        const context = brandContextOf(res)
        res.json(
          await readReport(deps.pool, context.brandId, params.reportId, context.actor === 'platform_owner'),
        )
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/reports/:reportId/pdf',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'A finished website report as a PDF to download',
    handlers: [
      validate({ params: reportParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof reportParams> }>(res)
        // The PDF never carries the cost or the Gemini answers: it is read as a customer would see it (a PDF is
        // handed to the business, and Gemini is not shown to customers yet).
        const report = await readReport(deps.pool, brandContextOf(res).brandId, params.reportId, false)
        if (report.state !== 'ready')
          throw new AppError(404, 'not_found', 'There is nothing at this address.')
        const bytes = await renderReportPdf(report)
        const host = (report.measurements?.host ?? new URL(report.siteUrl).hostname)
          .toLowerCase()
          .replace(/[^a-z0-9.-]/g, '-')
        const day = (report.finishedAt ?? report.createdAt).slice(0, 10)
        res.status(200)
        res.set({
          'content-type': 'application/pdf',
          'content-disposition': `attachment; filename="${host}-report-${day}.pdf"`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(Buffer.from(bytes))
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/prospect/close',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary: 'Close a prospect: it leaves the list and its reports stay readable',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        await closeProspect(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actor: { userId: principalOf(res).userId },
        })
        res.status(204).end()
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/prospects',
    access: { kind: 'platform_owner' },
    summary: 'Add a prospect: a business known only by its website',
    handlers: [
      validate({ body: prospectBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof prospectBody> }>(res)
        const made = await createProspect(deps.pool, deps, {
          ...body,
          actor: { userId: principalOf(res).userId },
        })
        res.status(201).json(made)
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/prospects',
    access: { kind: 'platform_owner' },
    summary: 'The prospects, newest first, each with its latest score',
    handlers: [
      async (_req, res) => {
        res.json({ prospects: await listProspects(deps.pool, principalOf(res).userId) })
      },
    ],
  })
}

export function registerReportWorkerRoutes(table: RouteTable, deps: JobsDeps): void {
  table.add({
    method: 'post',
    path: '/worker/jobs/:jobId/progress',
    access: { kind: 'attempt' },
    summary: 'A report job tells the screen how far it is',
    handlers: [
      validate({ params: jobParams, body: progressBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof progressBody> }>(res)
        const { reportId, ...progress } = body
        await recordProgress(deps, claimsOf(res), reportId, progress)
        res.status(204).end()
      },
    ],
  })
}
