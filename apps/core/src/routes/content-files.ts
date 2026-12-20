import express, { type RequestHandler } from 'express'
import type { Pool } from '@mkt/db'
import { FINISHED_MAX_BYTES } from '@mkt/shared'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import {
  addContentFile,
  contentFileBytes,
  LIBRARY_VIDEO_MAX,
  listContentFiles,
  removeContentFile,
} from '../content/library.ts'
import { readVideoSlice, VIDEO_CHUNK_BYTES, VIDEO_MAX_BYTES } from '../content/post-video.ts'
import { inputOf, validate } from '../validate.ts'

export interface ContentFileRouteDeps {
  pool: Pool
  audit: AuditSink
}

const brandParams = z.strictObject({ brandId: z.uuid() })
const fileParams = z.strictObject({
  brandId: z.uuid(),
  fileId: z.string().regex(/^([0-9a-f]{64}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i),
})
const emptyBody = z.strictObject({})

// One file is the raw body (a picture up to 3 MB or a video up to 100 MB; the bytes decide which, the declared type is
// never read). The parser reads one byte past the video limit so the route names a file over it.
const reader: RequestHandler = express.raw({ type: () => true, limit: VIDEO_MAX_BYTES + 1, inflate: false })
const rawBody: RequestHandler = (req, res, next) => {
  reader(req, res, (error?: unknown) => {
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

export function registerContentFileRoutes(table: RouteTable, deps: ContentFileRouteDeps): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/content-files',
    access: { kind: 'permission', permission: 'view_content' },
    summary:
      "The brand's own pictures and videos with where each is used, and the limits for adding more; no bytes",
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json({
          files: await listContentFiles(deps.pool, brandContextOf(res).brandId),
          limits: {
            pictureMaxBytes: FINISHED_MAX_BYTES,
            videoMaxBytes: VIDEO_MAX_BYTES,
            videosMax: LIBRARY_VIDEO_MAX,
          },
        })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content-files',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      'Add one picture (JPEG, PNG or WebP up to 3 MB) or video (MP4, MOV or WebM up to 100 MB) as the raw body, with its name in X-File-Name and X-Rights-Confirmed: yes once the owner has ticked that they may use it',
    handlers: [
      validate({ params: brandParams }),
      rawBody,
      async (req, res) => {
        const file = await addContentFile(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          bytes: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
          fileName: headerWords(req, 'x-file-name'),
          rightsConfirmed: headerWords(req, 'x-rights-confirmed') === 'yes',
        })
        res.status(201).json({ file })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/content-files/:fileId/file',
    access: { kind: 'permission', permission: 'view_content' },
    summary:
      'One file of the brand: a picture whole, or a video played in the page (with ranges) or as a download with ?download=1; sent in pieces, never held whole',
    handlers: [
      validate({ params: fileParams }),
      async (req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof fileParams> }>(res)
        const brandId = brandContextOf(res).brandId
        const file = await contentFileBytes(deps.pool, brandId, params.fileId)
        const safe = {
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        }
        if (file.kind === 'picture') {
          res.set({
            ...safe,
            'Content-Type': file.mime,
            'Content-Length': String(file.bytes.length),
            'Cache-Control': 'private, max-age=3600',
          })
          res.end(file.bytes)
          return
        }
        const total = file.byteLength
        const disposition = req.query.download === '1' ? 'attachment' : 'inline'
        res.set({
          ...safe,
          'Content-Type': file.mime,
          'Accept-Ranges': 'bytes',
          'Content-Disposition': `${disposition}; filename="${file.filename}"`,
          'Cache-Control': 'private, no-store',
        })
        // One range is honoured; anything else (none, several, malformed) is the whole file (RFC 9110: ignore it).
        const asked = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
        let start = 0
        let end = total - 1
        let partial = false
        if (asked !== null && !(asked[1] === '' && asked[2] === '')) {
          partial = true
          const [, from, to] = asked
          if (from === '') {
            start = Math.max(0, total - Number(to))
          } else {
            start = Number(from)
            end = to === '' ? total - 1 : Math.min(Number(to), total - 1)
          }
          if (!Number.isSafeInteger(start) || start > end || start >= total) {
            res.set('Content-Range', `bytes */${total}`)
            res.status(416).end()
            return
          }
        }
        res.set('Content-Length', String(end - start + 1))
        if (partial) res.set('Content-Range', `bytes ${start}-${end}/${total}`)
        res.status(partial ? 206 : 200)
        for (let at = start; at <= end && !res.destroyed; at += VIDEO_CHUNK_BYTES) {
          const piece = await readVideoSlice(
            deps.pool,
            brandId,
            file.sha256,
            at,
            Math.min(VIDEO_CHUNK_BYTES, end - at + 1),
          )
          if (!res.write(piece))
            await new Promise((resolve) => res.once('drain', resolve).once('close', resolve))
        }
        res.end()
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/content-files/:fileId/remove',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Take a file out of the library: no new post uses it; posts already made keep it',
    handlers: [
      validate({ params: fileParams, body: emptyBody }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof fileParams> }>(res)
        await removeContentFile(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          fileId: params.fileId,
        })
        res.json({ ok: true })
      },
    ],
  })
}
