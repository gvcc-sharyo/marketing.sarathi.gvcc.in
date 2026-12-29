import type { Pool } from '@mkt/db'
import type { Router } from 'express'
import type { Logger } from 'pino'
import { RouteTable } from './access/routes.ts'
import { PASSWORD_MIN } from './auth/policy.ts'
import { principalOf } from './auth/session.ts'
import type { AttemptLimiter } from './auth/limiter.ts'
import type { Auth } from './auth/options.ts'
import type { SellerDetails, SupportContact } from './config.ts'
import { csrfTokenFor } from './guard.ts'
import type { ChangeHandlers } from './content/change-handlers.ts'
import type { AuditSink, Mailer } from './ports.ts'
import { registerBrandRoutes } from './routes/brands.ts'
import { registerCheckoutRoutes } from './routes/checkout.ts'
import { registerCustomerRoutes } from './routes/customer.ts'
import { registerServicePauseRoutes } from './routes/service-pause.ts'
import type { PaymentProvider } from './payments/provider.ts'
import { registerAlertRoutes } from './routes/alerts.ts'
import { registerOverdueRoutes } from './routes/overdue.ts'
import type { NotifyDeps } from './notify/ports.ts'
import { registerApprovalRoutes } from './routes/approvals.ts'
import { registerContentSlotsRoutes } from './routes/content-slots.ts'
import { registerContentTodayRoutes } from './routes/content-today.ts'
import { registerPostColoursRoutes } from './routes/post-colours.ts'
import { registerPhotoRoutes, registerPhotoWorkerRoutes } from './routes/photos.ts'
import { registerContentFileRoutes } from './routes/content-files.ts'
import { registerSpendingSettingsRoutes } from './routes/spending-settings.ts'
import { registerApprovalSettingsRoutes } from './routes/approval-settings.ts'
import { registerOnboardingRoutes } from './routes/onboarding.ts'
import { registerContentPlanRoutes } from './routes/content-plan.ts'
import { registerDocumentRoutes } from './routes/documents.ts'
import { registerKillSwitchRoutes } from './routes/killswitch.ts'
import { releaseHeldJobs } from './killswitch/release.ts'
import { registerContentRoutes } from './routes/content.ts'
import { registerInviteRoutes } from './routes/invites.ts'
import { registerSignUpRoutes } from './routes/sign-up.ts'
import { registerAccountRoutes } from './routes/accounts.ts'
import { registerCustomerQuestionnaireRoutes } from './routes/customer-questionnaire.ts'
import { registerAgentReadRoutes, registerAgentRoutes } from './routes/agents.ts'
import { registerJobRoutes } from './routes/jobs.ts'
import { registerAuditRoutes, type OwnerView } from './routes/audit.ts'
import { registerHomeRoutes } from './routes/home.ts'
import { registerReportRoutes, registerReportWorkerRoutes } from './routes/reports.ts'
import { DEFAULT_REPORT_GEMINI, type ReportGemini } from './reports/service.ts'
import { registerCampaignDetailRoutes } from './routes/campaign-detail.ts'
import { registerAiPhotoWorkerRoutes, registerEstimateRoutes } from './routes/estimates.ts'
import { registerIdeaRoutes } from './routes/ideas.ts'
import { registerAeoRoutes } from './routes/aeo.ts'
import { registerStatusRoutes } from './routes/status.ts'
import { registerUserRoutes } from './routes/users.ts'
import { registerWorkerRoutes } from './routes/worker.ts'
import type { JobsDeps } from './jobs/service.ts'
import type { TriggerDeps } from './access/trigger-auth.ts'
import { registerTriggerRoutes, type DailyTrigger } from './routes/triggers.ts'

export interface ApiDeps {
  auth: Auth
  pool: Pool
  secret: string
  limiter: AttemptLimiter
  audit: AuditSink
  mailer: Mailer
  // The configured public origin: invite links never use anything from the request.
  origin: string
  onMailFailure?: (error: unknown) => void
  // The shortest password an invited person may choose; PASSWORD_MIN when unset.
  passwordMin?: number
  // The work engine; unset, no worker route is declared.
  jobs?: JobsDeps
  // Notification and alert delivery; the reconciliation timer route runs it.
  notify?: NotifyDeps
  // The payment provider (Razorpay or, on a test site, the stand-in). Unset: payments are off.
  payments?: PaymentProvider | null
  // Whether a visitor may make their own account (SELF_SERVE_SIGN_UP); closed by default.
  signUpOpen?: boolean
  // Whether a sign-up confirms its email address by a link before paying (CONFIRM_EMAIL); off by default.
  confirmEmail?: boolean
  // Offer picture posts on a photo made with AI (AI_PHOTOS); off by default.
  aiPhotos?: boolean
  // Sell paid ads. Unset in every deployment: the platform cannot run them yet (owner, 29 Dec 2026).
  paidAds?: boolean
  // Where a customer reaches a person (SUPPORT_EMAIL, SUPPORT_WHATSAPP). Unset: the screens say to ask the account
  // contact.
  support?: SupportContact
  // The seller on GST tax invoices (SELLER_LEGAL_NAME, SELLER_ADDRESS). Unset: no tax invoice is made.
  seller?: SellerDetails
  // Signed calls from n8n; unset, no trigger route is declared.
  triggers?: TriggerDeps
  // The daily duties behind POST /triggers/daily; unset, that route is not declared.
  daily?: DailyTrigger
  // The owner-view pool and the export store: the audit screens and the run detail read the log through them.
  // Unset, the routes that read the audit log are not declared.
  ownerView?: OwnerView
  // The most one website report may spend, in micro-USD (config REPORT_COST_CEILING_USD). Default 2 USD.
  reportCostCeilingUsdMicros?: bigint
  // The report's second engine: the Gemini model and its own ceiling in micro-USD (config REPORT_GEMINI_MODEL and
  // REPORT_GEMINI_CEILING_USD). Default gemini-3.5-flash-lite and 1.25 USD.
  reportGemini?: ReportGemini
  // The service's clock, for "this month" and the time of a verify. Unset: the system clock.
  now?: () => Date
  logger?: Logger
  // What "ask for changes" starts, by content kind (server.ts registers the strategy brief's). Unset: nothing starts.
  changeHandlers?: ChangeHandlers
}

export interface ApiContext {
  auth: Auth
  pool: Pool
}

// Every route of the service is declared here, through the table, and nowhere else.
export function createApi(
  deps: ApiDeps,
  extra?: (table: RouteTable, context: ApiContext) => void,
): { router: Router; table: RouteTable } {
  const table = new RouteTable()

  table.add({
    method: 'get',
    path: '/session',
    access: { kind: 'signed_in' },
    summary: 'The signed-in person, their memberships and the request token',
    handlers: [
      (_req, res) => {
        const principal = principalOf(res)
        res.json({
          user: { id: principal.userId, email: principal.email, name: principal.name },
          twoFactorEnabled: principal.twoFactorEnabled,
          needsSecondFactor: principal.needsSecondFactor,
          // Staging with the second factor off: the screens then ask for no code.
          secondFactorOff: deps.auth.secondFactorOff,
          // Only when one is set, so a dashboard that does not know the field yet still reads the reply.
          ...(deps.support ? { support: deps.support } : {}),
          enrolmentRequired: principal.needsSecondFactor && !principal.twoFactorEnabled,
          platformOwner: principal.isPlatformOwner,
          memberships: principal.memberships,
          csrfToken: csrfTokenFor(deps.secret, principal.sessionId),
        })
      },
    ],
  })

  // Public: who runs the service, for the terms and contact pages. Only what the tax invoices already print.
  table.add({
    method: 'get',
    path: '/company',
    access: { kind: 'public' },
    summary: 'The legal name and address of the company that runs the service, when set',
    handlers: [
      (_req, res) => {
        res.json(deps.seller ?? { legalName: null, addressLines: [] })
      },
    ],
  })

  // Public: the refunds, terms and privacy pages are read before anyone signs in. It carries only the two contact
  // details the deployment chose to publish.
  table.add({
    method: 'get',
    path: '/support-contact',
    access: { kind: 'public' },
    summary: 'Where a customer reaches a person: the support email and WhatsApp number, when set',
    handlers: [
      (_req, res) => {
        res.json(deps.support ?? { email: null, whatsapp: null })
      },
    ],
  })

  registerInviteRoutes(table, {
    auth: deps.auth,
    pool: deps.pool,
    limiter: deps.limiter,
    audit: deps.audit,
    passwordMin: deps.passwordMin ?? PASSWORD_MIN,
  })
  registerSignUpRoutes(table, {
    auth: deps.auth,
    pool: deps.pool,
    limiter: deps.limiter,
    audit: deps.audit,
    passwordMin: deps.passwordMin ?? PASSWORD_MIN,
    open: deps.signUpOpen === true,
    confirm: deps.confirmEmail === true,
    mailer: deps.mailer,
    secret: deps.secret,
    origin: deps.origin,
    now: deps.now ?? (() => new Date()),
    onMailFailure: deps.onMailFailure,
  })
  registerBrandRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerUserRoutes(table, {
    auth: deps.auth,
    pool: deps.pool,
    mailer: deps.mailer,
    audit: deps.audit,
    origin: deps.origin,
    onMailFailure: deps.onMailFailure,
  })

  // Before the content routes: their /content/:itemId would take /content/plan for an item.
  registerContentPlanRoutes(table, { pool: deps.pool, audit: deps.audit, jobs: deps.jobs })
  const contentNow = deps.jobs ? () => deps.jobs!.now() : (deps.now ?? (() => new Date()))
  registerContentTodayRoutes(table, { pool: deps.pool, now: contentNow })
  registerContentSlotsRoutes(table, { pool: deps.pool, audit: deps.audit, now: contentNow, jobs: deps.jobs })
  registerContentRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerApprovalRoutes(table, {
    pool: deps.pool,
    audit: deps.audit,
    changeHandlers: deps.changeHandlers,
    now: deps.now,
  })
  registerApprovalSettingsRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerPostColoursRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerPhotoRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerContentFileRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerSpendingSettingsRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerCustomerQuestionnaireRoutes(table, { pool: deps.pool, audit: deps.audit, now: deps.now })
  registerAccountRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerOnboardingRoutes(table, { pool: deps.pool, audit: deps.audit, jobs: deps.jobs, now: deps.now })
  registerDocumentRoutes(table, { pool: deps.pool, audit: deps.audit, logger: deps.logger })
  registerKillSwitchRoutes(table, {
    auth: deps.auth,
    pool: deps.pool,
    audit: deps.audit,
    afterRelease: deps.jobs ? releaseHeldJobs(deps.jobs) : undefined,
  })
  registerAlertRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerOverdueRoutes(table, { pool: deps.pool, audit: deps.audit })
  const now = deps.now ?? (() => new Date())
  registerStatusRoutes(table, { pool: deps.pool })
  registerHomeRoutes(table, { pool: deps.pool, now })
  registerCustomerRoutes(table, { pool: deps.pool, now, audit: deps.audit })
  registerServicePauseRoutes(table, { pool: deps.pool, audit: deps.audit })
  registerCheckoutRoutes(table, {
    pool: deps.pool,
    now,
    audit: deps.audit,
    provider: deps.payments ?? null,
    seller: deps.seller ?? null,
    confirmEmail: deps.confirmEmail === true,
    paidAds: deps.paidAds === true,
    logger: deps.logger,
  })
  registerAgentReadRoutes(table, {
    pool: deps.pool,
    now,
    audit: deps.ownerView ? { ownerView: deps.ownerView, sink: deps.audit } : undefined,
  })
  if (deps.ownerView)
    registerAuditRoutes(table, { ownerView: deps.ownerView, audit: deps.audit, now, logger: deps.logger })

  if (deps.jobs) {
    registerWorkerRoutes(
      table,
      deps.jobs,
      deps.notify,
      deps.reportCostCeilingUsdMicros,
      deps.reportGemini ?? DEFAULT_REPORT_GEMINI,
    )
    registerPhotoWorkerRoutes(table, { pool: deps.pool, audit: deps.audit })
    registerJobRoutes(table, deps.jobs)
    registerAgentRoutes(table, deps.jobs)
    registerReportRoutes(table, {
      pool: deps.pool,
      queue: deps.jobs.queue,
      backlogLimit: deps.jobs.backlogLimit,
      audit: deps.audit,
      now: deps.jobs.now,
      ceilingUsdMicros: deps.reportCostCeilingUsdMicros ?? 2_000_000n,
      gemini: deps.reportGemini ?? DEFAULT_REPORT_GEMINI,
    })
    registerReportWorkerRoutes(table, deps.jobs)
    registerIdeaRoutes(table, {
      pool: deps.pool,
      queue: deps.jobs.queue,
      backlogLimit: deps.jobs.backlogLimit,
      audit: deps.audit,
      now: deps.jobs.now,
      aiPhotos: deps.aiPhotos === true,
    })
    registerAeoRoutes(table, { pool: deps.pool })
    const estimateDeps = {
      pool: deps.pool,
      audit: deps.audit,
      now: deps.jobs.now,
      aiPhotos: deps.aiPhotos === true,
    }
    registerEstimateRoutes(table, estimateDeps)
    registerAiPhotoWorkerRoutes(table, estimateDeps)
    registerCampaignDetailRoutes(table, { pool: deps.pool, now: deps.jobs.now })
  }

  if (deps.triggers) registerTriggerRoutes(table, { audit: deps.audit, daily: deps.daily })

  extra?.(table, { auth: deps.auth, pool: deps.pool })
  return {
    router: table.build({ auth: deps.auth, pool: deps.pool, jobs: deps.jobs, triggers: deps.triggers }),
    table,
  }
}
