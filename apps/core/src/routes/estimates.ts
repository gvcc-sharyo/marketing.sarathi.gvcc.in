import type { Pool } from '@mkt/db'
import express, { type RequestHandler } from 'express'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import {
  decideCapSuggestion,
  decideEstimate,
  listCapSuggestions,
  listEstimates,
  methodOf,
  requestEstimate,
  type EstimatesReply,
} from '../estimates/service.ts'
import { acceptAiPhoto, claimAiPhoto, failAiPhoto, retryAiPhoto } from '../estimates/ai-photo.ts'
import { makePicture } from '../estimates/make-picture.ts'
import { AppError } from '../errors.ts'
import type { JobsDeps } from '../jobs/service.ts'
import { inputOf, validate } from '../validate.ts'

type Deps = Pick<JobsDeps, 'audit' | 'now'> & { pool: Pool; aiPhotos?: boolean }

const brandParams = z.strictObject({ brandId: z.uuid() })
const ideaParams = z.strictObject({ brandId: z.uuid(), ideaId: z.uuid() })
const estimateParams = z.strictObject({ brandId: z.uuid(), estimateId: z.uuid() })
const suggestionParams = z.strictObject({ brandId: z.uuid(), suggestionId: z.uuid() })
const makeBody = z.strictObject({ method: z.enum(['ai_video', 'canva', 'photo']) })

// Money decisions. Whoever may approve content asks for a price ("Make it"); only a person who may approve budgets sees
// the estimates and suggestions and says yes or not now.
export function registerEstimateRoutes(table: RouteTable, deps: Deps): void {
  const actorOf = (res: Parameters<typeof principalOf>[0]) => ({ userId: principalOf(res).userId })

  table.add({
    method: 'post',
    path: '/brands/:brandId/ideas/:ideaId/make',
    access: { kind: 'permission', permission: 'approve_content' },
    summary: 'Ask for the price of making a ready script one way; it waits in Approvals for a yes',
    handlers: [
      validate({ params: ideaParams, body: makeBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof ideaParams>
          body: z.infer<typeof makeBody>
        }>(res)
        res
          .status(201)
          .json(
            await requestEstimate(
              deps.pool,
              deps,
              brandContextOf(res).brandId,
              actorOf(res),
              params.ideaId,
              body.method,
              deps.aiPhotos === true,
            ),
          )
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/estimates',
    access: { kind: 'permission', permission: 'approve_budgets' },
    summary: 'The prices put to the customer for making things, and what is left of the AI limit',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const reply: EstimatesReply = await listEstimates(deps.pool, brandContextOf(res).brandId, deps.now())
        res.json(reply)
      },
    ],
  })

  for (const decision of ['approve', 'decline'] as const) {
    table.add({
      method: 'post',
      path: `/brands/:brandId/estimates/:estimateId/${decision}`,
      access: { kind: 'permission', permission: 'approve_budgets' },
      summary:
        decision === 'approve'
          ? 'Say yes to a price: refused when it is above the AI limit; a designed picture post is made at once and charged then, an AI photo when the worker hands it back'
          : 'Say not now to a price',
      handlers: [
        validate({ params: estimateParams }),
        async (_req, res) => {
          const { params } = inputOf<{ params: z.infer<typeof estimateParams> }>(res)
          res.json(
            await decideEstimate(
              deps.pool,
              deps,
              brandContextOf(res).brandId,
              actorOf(res),
              params.estimateId,
              decision,
            ),
          )
        },
      ],
    })
    table.add({
      method: 'post',
      path: `/brands/:brandId/cap-suggestions/:suggestionId/${decision}`,
      access: { kind: 'permission', permission: 'approve_budgets' },
      summary:
        decision === 'approve'
          ? 'Say yes to moving ad cap from one platform to another; the two caps change'
          : 'Say not now to moving ad cap; nothing changes',
      handlers: [
        validate({ params: suggestionParams }),
        async (_req, res) => {
          const { params } = inputOf<{ params: z.infer<typeof suggestionParams> }>(res)
          res.json(
            await decideCapSuggestion(
              deps.pool,
              deps,
              brandContextOf(res).brandId,
              actorOf(res),
              params.suggestionId,
              decision,
            ),
          )
        },
      ],
    })
  }

  table.add({
    method: 'post',
    path: '/brands/:brandId/estimates/:estimateId/make',
    access: { kind: 'permission', permission: 'approve_budgets' },
    summary:
      'Make an approved picture post again after making it failed; charged once, and a made one is returned as it is',
    handlers: [
      validate({ params: estimateParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof estimateParams> }>(res)
        const brandId = brandContextOf(res).brandId
        res.json(
          (await methodOf(deps.pool, brandId, params.estimateId)) === 'photo'
            ? await retryAiPhoto(deps.pool, deps, brandId, params.estimateId)
            : await makePicture(deps.pool, deps, brandId, actorOf(res), params.estimateId),
        )
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/cap-suggestions',
    access: { kind: 'permission', permission: 'approve_budgets' },
    summary: 'Suggestions to move ad cap between platforms, waiting ones first',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json({ items: await listCapSuggestions(deps.pool, brandContextOf(res).brandId) })
      },
    ],
  })
}

const photoParams = z.strictObject({ estimateId: z.uuid() })
const failedBody = z.strictObject({ brandId: z.uuid(), why: z.enum(['not_set_up', 'no_picture', 'error']) })
const reader = express.raw({ type: () => true, limit: '8mb' })
const rawPhoto: RequestHandler = (req, res, next) => {
  reader(req, res, (error?: unknown) =>
    error ? next(new AppError(400, 'not_a_picture', 'That is not a picture that can be used.')) : next(),
  )
}

// The worker's side of a photo made with AI. With AI_PHOTOS off nothing is handed out, and what waits is ended.
export function registerAiPhotoWorkerRoutes(table: RouteTable, deps: Deps): void {
  table.add({
    method: 'post',
    path: '/worker/ai-pictures/claim',
    access: { kind: 'worker' },
    summary: 'The worker takes the next approved AI photo, with the scene to make and its shape',
    handlers: [
      validate({ body: z.strictObject({}) }),
      async (_req, res) => {
        res.json({ picture: await claimAiPhoto(deps.pool, deps, deps.aiPhotos === true) })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/worker/ai-pictures/:estimateId/image',
    access: { kind: 'worker' },
    summary:
      'The worker hands over the photo, as the raw body, with the brand in X-Brand-Id; the post is made',
    handlers: [
      validate({ params: photoParams }),
      rawPhoto,
      async (req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof photoParams> }>(res)
        const brand = z.uuid().safeParse(req.headers['x-brand-id'])
        if (!brand.success) throw new AppError(400, 'brand_needed', 'Send the brand in X-Brand-Id.')
        const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
        res.json(
          await acceptAiPhoto(deps.pool, deps, { brandId: brand.data, estimateId: params.estimateId, bytes }),
        )
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/worker/ai-pictures/:estimateId/failed',
    access: { kind: 'worker' },
    summary: 'The worker says no photo could be made, and why; the yes stays and nothing is charged',
    handlers: [
      validate({ params: photoParams, body: failedBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof photoParams>
          body: z.infer<typeof failedBody>
        }>(res)
        await failAiPhoto(deps.pool, deps, {
          brandId: body.brandId,
          estimateId: params.estimateId,
          why: body.why,
        })
        res.json({ ok: true })
      },
    ],
  })
}
