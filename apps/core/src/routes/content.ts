import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool } from '@mkt/db'
import {
  contentPayloadSchema,
  postEditSchema,
  postPhotoSchema,
  postPlatformPictureSchema,
  postReuseSchema,
} from '@mkt/shared'
import express, { type RequestHandler } from 'express'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { approveBulk } from '../content/bulk.ts'
import { manualPostsOf } from '../content/manual-post.ts'
import { editPost } from '../content/post-edit.ts'
import { useFinishedPicture } from '../content/post-finished.ts'
import { useOwnMedia } from '../content/post-own-media.ts'
import { VIDEO_MAX_BYTES } from '../content/post-video.ts'
import { usePlatformPicture } from '../content/post-platform-picture.ts'
import { reusePostVersion } from '../content/post-reuse.ts'
import { replacePhoto } from '../content/post-photo.ts'
import { VERSION_STATES } from '../content/states.ts'
import { createVersion } from '../content/versions.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { publicProvenance } from '../photos/pictures.ts'
import { inputOf, validate } from '../validate.ts'

export interface ContentRouteDeps {
  pool: Pool
  audit: AuditSink
}

// The owner's own file is the raw body (a picture up to 3 MB or a video up to 100 MB; the bytes decide which, the
// declared type is never read). The parser reads one byte past the video limit so the route names a file over it.
const ownMediaReader: RequestHandler = express.raw({
  type: () => true,
  limit: VIDEO_MAX_BYTES + 1,
  inflate: false,
})
const ownMediaBody: RequestHandler = (req, res, next) => {
  ownMediaReader(req, res, (error?: unknown) => {
    if ((error as { type?: string } | undefined)?.type === 'entity.too.large')
      return next(
        new AppError(
          413,
          'too_large',
          'This file is over the limit of 100 MB. Save it smaller and add it again.',
        ),
      )
    next(error)
  })
}
const headerWords = (req: express.Request, name: string): string => {
  const raw = req.headers[name]
  if (typeof raw !== 'string') return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return ''
  }
}
const ownMediaVersion = z.strictObject({ id: z.uuid(), hash: z.string().min(1).max(200) })

const brandParams = z.strictObject({ brandId: z.uuid() })
const itemParams = z.strictObject({ brandId: z.uuid(), itemId: z.uuid() })
const listQuery = z.strictObject({
  state: z.enum(VERSION_STATES).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  // `oldest` lists by how long each item has waited, oldest first, so the row cap drops the newest, not the
  // oldest; the default is newest first.
  order: z.enum(['newest', 'oldest']).optional(),
})
// What a client may send: the payload without the fields the server owns.
const editBody = contentPayloadSchema.omit({ schema: true, brand_id: true, content_item_id: true })

const notFound = () => new AppError(404, 'not_found', 'There is nothing at this address.')

const bulkBody = z.strictObject({
  items: z
    .array(
      z.strictObject({
        itemId: z.uuid(),
        versionId: z.uuid(),
        hash: z.string().min(1).max(200),
        hash_scheme: z.literal('cv1'),
      }),
    )
    .min(1)
    .max(50),
})

export function registerContentRoutes(table: RouteTable, deps: ContentRouteDeps): void {
  // Before the routes with an item in the path.
  table.add({
    method: 'post',
    path: '/brands/:brandId/content/approve-bulk',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'Approve several posts at once, each against its own hash; the ones that cannot be are skipped and said',
    handlers: [
      validate({ params: brandParams, body: bulkBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof bulkBody> }>(res)
        const context = brandContextOf(res)
        res.json(
          await approveBulk(deps.pool, deps, {
            brandId: context.brandId,
            actor: { kind: 'user', userId: principalOf(res).userId },
            role: context.actor,
            items: body.items,
          }),
        )
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/content',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The content of a brand with the state of each current version, filtered by state or overdue',
    handlers: [
      validate({ params: brandParams, query: listQuery }),
      async (_req, res) => {
        const { query } = inputOf<{ query: z.infer<typeof listQuery> }>(res)
        const brandId = brandContextOf(res).brandId
        const rows = await withBrand(deps.pool, brandId, async (client) => {
          const found = await client.query(
            `select i.id, i.kind, i.current_version_id, v.number, s.state, v.created_at,
                    v.payload_canonical::jsonb ->> 'title' as title,
                    coalesce(r.overdue, false) as overdue, r.requested_at,
                    s.state = 'awaiting_approval' and exists (
                      select 1 from app.content_version pv
                        join app.approval a on a.brand_id = pv.brand_id and a.content_version_id = pv.id
                       where pv.brand_id = i.brand_id and pv.content_item_id = i.id
                         and pv.number = v.number - 1 and a.decision = 'changes_requested'
                         and v.provenance ->> 'source' = 'copywriter'
                    ) as after_comment
               from app.content_item i
               left join app.content_version v on v.id = i.current_version_id
               left join app.content_version_state s on s.content_version_id = v.id
               left join app.approval_request r on r.content_version_id = v.id and r.closed_at is null
              where i.brand_id = $1
                and ($2::app.version_state is null or s.state = $2)
                and ($3::boolean is null or coalesce(r.overdue, false) = $3)
              order by case when $4::text = 'oldest'
                            then coalesce(r.requested_at, v.created_at, i.created_at) end,
                       coalesce(v.created_at, i.created_at) desc, i.id
              limit 200`,
            [
              brandId,
              query.state ?? null,
              query.overdue === undefined ? null : query.overdue === 'true',
              query.order ?? 'newest',
            ],
          )
          return found.rows
        })
        res.json({
          items: rows.map((r) => ({
            id: r.id,
            kind: r.kind,
            currentVersionId: r.current_version_id,
            number: r.number,
            state: r.state,
            title: r.title,
            overdue: r.overdue,
            requestedAt: r.requested_at,
            createdAt: r.created_at,
            // The newest version was written after the owner's comment on the one before it (R134).
            afterComment: r.after_comment === true,
          })),
        })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/content/:itemId',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'One content item with all its versions, their states and their check results',
    handlers: [
      validate({ params: itemParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof itemParams> }>(res)
        const brandId = brandContextOf(res).brandId
        const result = await withBrand(deps.pool, brandId, async (client) => {
          const item = await client.query(
            'select id, kind, current_version_id, created_at from app.content_item where brand_id = $1 and id = $2',
            [brandId, params.itemId],
          )
          if (item.rowCount === 0) return null
          const versions = await client.query(
            `select v.id, v.number, v.hash, v.hash_scheme, v.payload_canonical, v.provenance, v.created_by_kind,
                    v.created_by_user, v.created_by_run, v.created_at, s.state, s.updated_at
               from app.content_version v
               join app.content_version_state s on s.content_version_id = v.id
              where v.brand_id = $1 and v.content_item_id = $2
              order by v.number`,
            [brandId, params.itemId],
          )
          const checks = await client.query(
            `select c.content_version_id, c.check_name, c.kind, c.passed, c.score, c.detail, c.created_at
               from app.check_result c
               join app.content_version v on v.id = c.content_version_id
              where c.brand_id = $1 and v.content_item_id = $2
              order by c.created_at, c.id`,
            [brandId, params.itemId],
          )
          const asked = await client.query(
            `select a.content_version_id, a.comment, a.decided_at, a.decided_by
               from app.approval a
               join app.content_version v on v.brand_id = a.brand_id and v.id = a.content_version_id
              where a.brand_id = $1 and v.content_item_id = $2 and a.decision = 'changes_requested'
              order by a.decided_at, a.id`,
            [brandId, params.itemId],
          )
          const posted = await manualPostsOf(client, brandId, params.itemId)
          return {
            item: item.rows[0],
            versions: versions.rows,
            checks: checks.rows,
            asked: asked.rows,
            posted,
          }
        })
        if (!result) throw notFound()
        const checksOf = (versionId: string) =>
          result.checks
            .filter((c) => c.content_version_id === versionId)
            .map((c) => ({
              name: c.check_name,
              kind: c.kind,
              passed: c.passed,
              // A quality score is a whole number from 1 to 5; a blocking check has none.
              score: c.score,
              detail: c.detail,
              at: c.created_at,
            }))
        const changeOf = (versionId: string) => {
          const asked = result.asked.filter((a) => a.content_version_id === versionId).at(-1)
          return asked === undefined
            ? null
            : {
                comment: (asked.comment as string | null) ?? '',
                at: asked.decided_at as string,
                by: asked.decided_by as string,
              }
        }
        res.json({
          id: result.item.id,
          kind: result.item.kind,
          currentVersionId: result.item.current_version_id,
          createdAt: result.item.created_at,
          versions: result.versions.map((v) => ({
            id: v.id,
            number: v.number,
            state: v.state,
            stateChangedAt: v.updated_at,
            hash: v.hash,
            hashScheme: v.hash_scheme,
            payload: JSON.parse(v.payload_canonical as string),
            provenance: publicProvenance(v.provenance),
            createdBy: { kind: v.created_by_kind, userId: v.created_by_user, runId: v.created_by_run },
            createdAt: v.created_at,
            checks: checksOf(v.id as string),
            // What the approver wrote when they asked for changes to this version, if they did (the latest one).
            changeRequest: changeOf(v.id as string),
            // When and where the owner posted it by hand, while that stands; null otherwise.
            manualPost: result.posted.get(v.id as string) ?? null,
          })),
        })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/versions',
    access: { kind: 'permission', permission: 'approve_content' },
    summary: 'Edit a content item: store the payload as its next version',
    handlers: [
      validate({ params: itemParams, body: editBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof itemParams>
          body: Record<string, unknown>
        }>(res)
        const brandId = brandContextOf(res).brandId
        try {
          const created = await withBrand(deps.pool, brandId, async (client) => {
            // A brief is never edited by an approver (plan, M11): it changes only through "ask for changes".
            const item = await client.query<{ kind: string }>(
              'select kind from app.content_item where brand_id = $1 and id = $2',
              [brandId, params.itemId],
            )
            if (item.rows[0]?.kind === 'strategy_brief') {
              throw new AppError(
                409,
                'ask_for_changes_instead',
                'A brief is changed by asking for changes, not by editing it.',
              )
            }
            // A post is changed through the post edit, which checks the new text again before it can wait for
            // approval (the generic route would leave the new version a draft that nothing moves on).
            if (item.rows[0]?.kind === 'social_post') {
              throw new AppError(
                409,
                'use_post_edit',
                'A post is changed with the edit form, which checks the new text again.',
              )
            }
            return createVersion(client, deps, {
              brandId,
              contentItemId: params.itemId,
              payload: body,
              createdBy: { kind: 'user', userId: principalOf(res).userId },
            })
          })
          res.status(201).json(created)
        } catch (error) {
          if (error instanceof PayloadRejected) {
            throw new AppError(400, 'payload_rejected', 'The content cannot be stored.', {
              path: error.path,
              message: error.message,
            })
          }
          throw error
        }
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/post-photo',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'Replace the photo of a post with another photo of the brand library: a new version, checked again, and nothing else changes',
    handlers: [
      validate({ params: itemParams, body: postPhotoSchema }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof itemParams>
          body: z.infer<typeof postPhotoSchema>
        }>(res)
        const context = brandContextOf(res)
        const revised = await replacePhoto(deps.pool, deps, {
          brandId: context.brandId,
          itemId: params.itemId,
          actor: { kind: 'user', userId: principalOf(res).userId },
          role: context.actor,
          change: body,
        })
        res.status(201).json(revised)
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/post-finished-picture',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'Use a finished picture of the brand library for a post exactly as it is (its words are in it): a new version, checked again, and nothing else changes',
    handlers: [
      validate({ params: itemParams, body: postPhotoSchema }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof itemParams>
          body: z.infer<typeof postPhotoSchema>
        }>(res)
        const context = brandContextOf(res)
        const revised = await useFinishedPicture(deps.pool, deps, {
          brandId: context.brandId,
          itemId: params.itemId,
          actor: { kind: 'user', userId: principalOf(res).userId },
          role: context.actor,
          change: body,
        })
        res.status(201).json(revised)
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/own-media',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      "Use the owner's own picture (up to 3 MB) or video (MP4, MOV or WebM up to 100 MB) for a post, as the raw body: a new version with the same words, checked again, and nothing else changes",
    handlers: [
      validate({ params: itemParams }),
      ownMediaBody,
      async (req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof itemParams> }>(res)
        const version = ownMediaVersion.safeParse({
          id: headerWords(req, 'x-version-id'),
          hash: headerWords(req, 'x-version-hash'),
        })
        if (!version.success)
          throw new AppError(
            400,
            'invalid_request',
            'The version of the post is missing. Reload the page and try again.',
          )
        const context = brandContextOf(res)
        const made = await useOwnMedia(deps.pool, deps, {
          brandId: context.brandId,
          itemId: params.itemId,
          actor: { kind: 'user', userId: principalOf(res).userId },
          role: context.actor,
          bytes: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
          alt: headerWords(req, 'x-photo-alt'),
          fileName: headerWords(req, 'x-file-name'),
          versionId: version.data.id,
          hash: version.data.hash,
        })
        res.status(201).json(made)
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/post-platform-picture',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      "Make a post on a finished picture with the platform's own picture instead, with the background and layout from the fixed lists: a new version, checked again",
    handlers: [
      validate({ params: itemParams, body: postPlatformPictureSchema }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof itemParams>
          body: z.infer<typeof postPlatformPictureSchema>
        }>(res)
        const context = brandContextOf(res)
        const revised = await usePlatformPicture(deps.pool, deps, {
          brandId: context.brandId,
          itemId: params.itemId,
          actor: { kind: 'user', userId: principalOf(res).userId },
          role: context.actor,
          change: body,
        })
        res.status(201).json(revised)
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/post-reuse',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'Use an older version of a post again: it becomes the next version, checked again, and the approval is of the new hash',
    handlers: [
      validate({ params: itemParams, body: postReuseSchema }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof itemParams>
          body: z.infer<typeof postReuseSchema>
        }>(res)
        const context = brandContextOf(res)
        const revised = await reusePostVersion(deps.pool, deps, {
          brandId: context.brandId,
          itemId: params.itemId,
          actor: { kind: 'user', userId: principalOf(res).userId },
          role: context.actor,
          change: body,
        })
        res.status(201).json(revised)
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content/:itemId/post-edit',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'Edit the caption, hashtags and call to action of a post; the code checks run again on the new version',
    handlers: [
      validate({ params: itemParams, body: postEditSchema }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof itemParams>
          body: z.infer<typeof postEditSchema>
        }>(res)
        const context = brandContextOf(res)
        const revised = await editPost(deps.pool, deps, {
          brandId: context.brandId,
          itemId: params.itemId,
          actor: { kind: 'user', userId: principalOf(res).userId },
          role: context.actor,
          edit: body,
        })
        res.status(201).json(revised)
      },
    ],
  })
}
