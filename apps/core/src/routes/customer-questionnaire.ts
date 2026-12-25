import type { Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import {
  finishCustomerQuestionnaire,
  readCustomerQuestionnaire,
  saveCustomerAnswer,
} from '../onboarding/customer-questionnaire.ts'
import { ANSWER_MAX } from '../onboarding/questionnaire.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

const brandParams = z.strictObject({ brandId: z.uuid() })
const answerParams = z.strictObject({ brandId: z.uuid(), questionId: z.uuid() })
const answerBody = z.strictObject({ value: z.string().max(ANSWER_MAX) })

// The self-serve customer's questionnaire. Everything is behind edit_profile (the business's admin and the owner);
// the service itself refuses a business the platform team runs and one that has not paid.
export function registerCustomerQuestionnaireRoutes(
  table: RouteTable,
  deps: { pool: Pool; audit: AuditSink; now?: () => Date },
): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/questionnaire',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: "The customer's own questionnaire: its parts, questions, suggestions and answers",
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json(await readCustomerQuestionnaire(deps.pool, brandContextOf(res).brandId))
      },
    ],
  })
  table.add({
    method: 'put',
    path: '/brands/:brandId/questionnaire/answers/:questionId',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      'Save one answer as typed; an empty value removes it; refused once the questionnaire is finished',
    handlers: [
      validate({ params: answerParams, body: answerBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof answerParams>
          body: z.infer<typeof answerBody>
        }>(res)
        res.json(
          await saveCustomerAnswer(deps.pool, {
            brandId: brandContextOf(res).brandId,
            questionId: params.questionId,
            value: body.value,
            actor: { userId: principalOf(res).userId },
          }),
        )
      },
    ],
  })
  table.add({
    method: 'post',
    path: '/brands/:brandId/questionnaire/finish',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Start my agents: finish the questionnaire once the needed parts are answered',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json(
          await finishCustomerQuestionnaire(deps.pool, deps, {
            brandId: brandContextOf(res).brandId,
            actor: { userId: principalOf(res).userId },
          }),
        )
      },
    ],
  })
}
