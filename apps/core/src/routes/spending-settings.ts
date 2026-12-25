import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { limitsFor, ON_LIMIT, settingRow, settingsOf } from '../spending/limits.ts'
import { inputOf, validate } from '../validate.ts'

// What the customer changes on the Spending screen: the AI content and overall limits (the ad limits are set where the
// accounts are, PUT /brands/:id/accounts/:platform/cap), the alerts they want, and what happens at a limit.

export interface SpendingSettingsDeps {
  pool: Pool
  audit: AuditSink
}

const brandParams = z.strictObject({ brandId: z.uuid() })
const rupees = z.number().int().min(0).max(100_000_000)
const limitsBody = z
  .strictObject({ aiCapInr: rupees.optional(), overallCapInr: rupees.optional() })
  .refine((b) => b.aiCapInr !== undefined || b.overallCapInr !== undefined, 'say which limit to change')
const settingsBody = z
  .strictObject({
    alertAt50: z.boolean().optional(),
    alertAt80: z.boolean().optional(),
    alertAt100: z.boolean().optional(),
    alertEarly: z.boolean().optional(),
    alertLowCredit: z.boolean().optional(),
    alertWaiting: z.boolean().optional(),
    onLimit: z.enum(ON_LIMIT).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'say what to change')

const UPSERT = `insert into app.spend_setting
    (brand_id, ai_cap_inr, overall_cap_inr, alert_at_50, alert_at_80, alert_at_100, alert_early, alert_low_credit,
     alert_waiting, on_limit)
  values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
  on conflict (brand_id) do update set
    ai_cap_inr = excluded.ai_cap_inr, overall_cap_inr = excluded.overall_cap_inr, alert_at_50 = excluded.alert_at_50,
    alert_at_80 = excluded.alert_at_80, alert_at_100 = excluded.alert_at_100, alert_early = excluded.alert_early,
    alert_low_credit = excluded.alert_low_credit, alert_waiting = excluded.alert_waiting,
    on_limit = excluded.on_limit, updated_at = now()`

export function registerSpendingSettingsRoutes(table: RouteTable, deps: SpendingSettingsDeps): void {
  table.add({
    method: 'put',
    path: '/brands/:brandId/spending/limits',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Set the most AI content may cost in a month, and the most AI content and ads may cost together',
    handlers: [
      validate({ params: brandParams, body: limitsBody }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        const { body } = inputOf<{ body: z.infer<typeof limitsBody> }>(res)
        const actor = principalOf(res).userId
        await withBrand(deps.pool, brandId, async (client) => {
          const before = await limitsFor(client, brandId)
          if (before === null)
            throw new AppError(409, 'nothing_bought', 'Nothing is bought yet, so there is no limit to set.')
          if (body.aiCapInr !== undefined && before.ai === null)
            throw new AppError(409, 'no_ai_content', 'You did not buy AI content, so it has no limit.')
          if (body.overallCapInr !== undefined && before.overall === null)
            throw new AppError(
              409,
              'no_extra_costs',
              'Nothing you bought costs extra, so there is no overall limit.',
            )
          const row = await settingRow(client, brandId)
          const s = settingsOf(row)
          const ai = body.aiCapInr ?? row?.ai_cap_inr ?? null
          const overall = body.overallCapInr ?? row?.overall_cap_inr ?? null
          await client.query(UPSERT, [
            brandId,
            ai,
            overall,
            s.alertAt50,
            s.alertAt80,
            s.alertAt100,
            s.alertEarly,
            s.alertLowCredit,
            s.alertWaiting,
            s.onLimit,
          ])
          await deps.audit.record(
            {
              action: 'spend_limit.set',
              actor,
              brandId,
              subject: brandId,
              outcome: 'success',
              detail: {
                ...(body.aiCapInr === undefined
                  ? {}
                  : { ai: { from: before.ai?.limitInr ?? null, to: body.aiCapInr } }),
                ...(body.overallCapInr === undefined
                  ? {}
                  : { overall: { from: before.overall?.limitInr ?? null, to: body.overallCapInr } }),
              },
            },
            client,
          )
        })
        res.json({ ok: true })
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/spending/settings',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Choose which spending alerts are wanted, and what happens when a limit is reached',
    handlers: [
      validate({ params: brandParams, body: settingsBody }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        const { body } = inputOf<{ body: z.infer<typeof settingsBody> }>(res)
        const actor = principalOf(res).userId
        const settings = await withBrand(deps.pool, brandId, async (client) => {
          const row = await settingRow(client, brandId)
          const before = settingsOf(row)
          const next = { ...before, ...body }
          await client.query(UPSERT, [
            brandId,
            row?.ai_cap_inr ?? null,
            row?.overall_cap_inr ?? null,
            next.alertAt50,
            next.alertAt80,
            next.alertAt100,
            next.alertEarly,
            next.alertLowCredit,
            next.alertWaiting,
            next.onLimit,
          ])
          await deps.audit.record(
            {
              action: 'spend_settings.changed',
              actor,
              brandId,
              subject: brandId,
              outcome: 'success',
              detail: { changed: Object.keys(body), onLimit: next.onLimit },
            },
            client,
          )
          return next
        })
        res.json({ settings })
      },
    ],
  })
}
