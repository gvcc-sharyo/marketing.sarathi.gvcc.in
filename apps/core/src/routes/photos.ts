import { createHash } from 'node:crypto'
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
  acceptCandidate,
  addUpload,
  ALT_MAX,
  claimImport,
  confirmCandidate,
  deleteRetiredPhoto,
  discardCandidate,
  editPhoto,
  finishImport,
  listPhotos,
  photoWord,
  readPhotoFile,
  requestImport,
  retirePhoto,
  setImageHost,
  SUBJECT_MAX,
  TITLE_MAX,
} from '../photos/library.ts'
import { postPictureDownload } from '../content/post-download.ts'
import { postVideoMeta, readVideoSlice, VIDEO_CHUNK_BYTES } from '../content/post-video.ts'
import { alternativePicture, versionPicture } from '../photos/pictures.ts'
import { inputOf, validate } from '../validate.ts'

export interface PhotoRouteDeps {
  pool: Pool
  audit: AuditSink
}

const brandParams = z.strictObject({ brandId: z.uuid() })
const photoParams = z.strictObject({ brandId: z.uuid(), photoId: z.uuid() })
const importParams = z.strictObject({ importId: z.uuid() })
const brandHeader = z.uuid()
const emptyBody = z.strictObject({})

// A header cannot carry every character, so the words arrive percent-encoded.
const headerText = (req: express.Request, name: string): string | undefined => {
  const raw = req.headers[name]
  if (typeof raw !== 'string') return undefined
  try {
    return decodeURIComponent(raw)
  } catch {
    return ''
  }
}

// The upload is the file's own bytes; the type it declares is not read at all (the bytes decide). The parser reads
// one byte past the limit so a file over it is measured and named by the checker; past even that it is turned away.
const reader: RequestHandler = express.raw({
  type: () => true,
  limit: FINISHED_MAX_BYTES + 1,
  inflate: false,
})
const rawBody: RequestHandler = (req, res, next) => {
  reader(req, res, (error?: unknown) => {
    if ((error as { type?: string } | undefined)?.type === 'entity.too.large')
      return next(
        new AppError(
          413,
          'too_large',
          'This picture is over the limit of 3 MB. Save it smaller and add it again.',
        ),
      )
    next(error)
  })
}
const bodyOf = (req: express.Request): Buffer => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0))

const editBody = z
  .strictObject({
    title: z.string().optional(),
    subject: z.string().optional(),
    alt: z.string().optional(),
  })
  .refine(
    (b) => b.title !== undefined || b.subject !== undefined || b.alt !== undefined,
    'say what to change',
  )
const confirmBody = z.strictObject({ subject: z.string(), alt: z.string(), title: z.string().optional() })
const importBody = z.strictObject({ url: z.string().min(1).max(2100) })
const finishBody = z.strictObject({ brandId: z.uuid(), failed: z.boolean(), message: z.string().max(500) })

export function registerPhotoRoutes(table: RouteTable, deps: PhotoRouteDeps): void {
  // Looking: everyone who may approve (the replace-the-photo control lists the library). Changing: the profile editors.
  table.add({
    method: 'get',
    path: '/brands/:brandId/photos',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      "The brand's photos in force and the ones waiting for the owner, with the last website import; no bytes",
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json(await listPhotos(deps.pool, brandContextOf(res).brandId))
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/photos',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      'Add a photo (JPEG, PNG or WebP up to 1.5 MB) as the raw body, with its product and description in X-Photo-Subject and X-Photo-Alt',
    handlers: [
      validate({ params: brandParams }),
      rawBody,
      async (req, res) => {
        const fileName = headerText(req, 'x-file-name')
        const kind = headerText(req, 'x-photo-kind') === 'finished' ? 'finished' : 'photo'
        const subjectText = headerText(req, 'x-photo-subject')
        const photo = await addUpload(deps.pool, deps, {
          kind,
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          bytes: bodyOf(req),
          title: photoWord(
            fileName === undefined || fileName.trim() === '' ? 'photo' : fileName.slice(0, TITLE_MAX),
            TITLE_MAX,
            'title',
          ),
          // A finished picture needs no product: what is written there is the post it is for, and may be left out.
          subject:
            kind === 'finished' && (subjectText === undefined || subjectText.trim() === '')
              ? ''
              : photoWord(subjectText, SUBJECT_MAX, kind === 'finished' ? 'post' : 'product'),
          alt: photoWord(headerText(req, 'x-photo-alt'), ALT_MAX, 'description'),
        })
        res.status(201).json({ photo })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/photos/:photoId/file',
    access: { kind: 'permission', permission: 'approve_content' },
    summary: 'The picture of one photo of the brand, with headers that keep it inert',
    handlers: [
      validate({ params: photoParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof photoParams> }>(res)
        const file = await readPhotoFile(deps.pool, brandContextOf(res).brandId, params.photoId)
        res.set({
          'Content-Type': file.mime,
          'Content-Length': String(file.bytes.length),
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cache-Control': 'private, max-age=3600',
        })
        res.end(file.bytes)
      },
    ],
  })

  table.add({
    method: 'patch',
    path: '/brands/:brandId/photos/:photoId',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: "Change a photo's title, product or description (never its picture)",
    handlers: [
      validate({ params: photoParams, body: editBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof photoParams>
          body: z.infer<typeof editBody>
        }>(res)
        const change: { title?: string; subject?: string; alt?: string } = {}
        if (body.title !== undefined) change.title = photoWord(body.title, TITLE_MAX, 'title')
        // An empty text is passed on: only the library knows whether this one is a photo (needs a product) or not.
        if (body.subject !== undefined)
          change.subject = body.subject.trim() === '' ? '' : photoWord(body.subject, SUBJECT_MAX, 'product')
        if (body.alt !== undefined) change.alt = photoWord(body.alt, ALT_MAX, 'description')
        res.json({
          photo: await editPhoto(deps.pool, deps, {
            brandId: brandContextOf(res).brandId,
            actorId: principalOf(res).userId,
            photoId: params.photoId,
            change,
          }),
        })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/photos/:photoId/retire',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Retire a photo: no new post uses it; posts already made keep their picture',
    handlers: [
      validate({ params: photoParams, body: emptyBody }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof photoParams> }>(res)
        await retirePhoto(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          photoId: params.photoId,
        })
        res.json({ ok: true })
      },
    ],
  })

  // The picture of a post version, as an image: the same people who may read the post may read it.
  const sendPicture = (res: express.Response, svg: string | null) => {
    if (svg === null) throw new AppError(404, 'not_found', 'There is nothing at this address.')
    // A version's picture never changes, so it is kept by the browser (and checked by its hash, which costs nothing
    // when nothing changed): the heavy picture is not fetched or decoded again each time the screen is drawn.
    const etag = `"${createHash('sha256').update(svg).digest('hex').slice(0, 32)}"`
    res.set({
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=86400, immutable',
      ETag: etag,
    })
    if (res.req.headers['if-none-match'] === etag) {
      res.status(304).end()
      return
    }
    res.set('Content-Length', String(Buffer.byteLength(svg)))
    res.end(svg)
  }
  const versionParams = z.strictObject({ brandId: z.uuid(), itemId: z.uuid(), versionId: z.uuid() })
  table.add({
    method: 'get',
    path: '/brands/:brandId/content/:itemId/versions/:versionId/picture',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The picture of one version of a post, as an image that cannot run anything',
    handlers: [
      validate({ params: versionParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof versionParams> }>(res)
        sendPicture(
          res,
          await versionPicture(deps.pool, brandContextOf(res).brandId, params.itemId, params.versionId),
        )
      },
    ],
  })
  table.add({
    method: 'get',
    path: '/brands/:brandId/content/:itemId/versions/:versionId/post-picture',
    access: { kind: 'permission', permission: 'view_content' },
    summary:
      'The picture of one version of a post as a PNG file to upload to the channel by hand (the size the post was drawn for)',
    handlers: [
      validate({ params: versionParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof versionParams> }>(res)
        const file = await postPictureDownload(
          deps.pool,
          brandContextOf(res).brandId,
          params.itemId,
          params.versionId,
        )
        if (file === null) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        res.setHeader('content-type', 'image/png')
        res.setHeader('content-disposition', `attachment; filename="${file.filename}"`)
        res.setHeader('x-content-type-options', 'nosniff')
        res.setHeader('cache-control', 'private, no-store')
        res.send(file.bytes)
      },
    ],
  })
  table.add({
    method: 'get',
    path: '/brands/:brandId/content/:itemId/versions/:versionId/post-video',
    access: { kind: 'permission', permission: 'view_content' },
    summary:
      "The owner's own video of one version of a post: played in the page (with ranges), or as a file to upload to the channel by hand with ?download=1. Sent in pieces, never held whole",
    handlers: [
      validate({ params: versionParams }),
      async (req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof versionParams> }>(res)
        const brandId = brandContextOf(res).brandId
        const file = await postVideoMeta(deps.pool, brandId, params.itemId, params.versionId)
        if (file === null) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        const total = file.byteLength
        const disposition = req.query.download === '1' ? 'attachment' : 'inline'
        res.set({
          'Content-Type': file.mime,
          'Accept-Ranges': 'bytes',
          'Content-Disposition': `${disposition}; filename="${file.filename}"`,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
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
  const alternativeParams = z.strictObject({
    brandId: z.uuid(),
    itemId: z.uuid(),
    versionId: z.uuid(),
    index: z.coerce.number().int().min(0).max(9),
  })
  table.add({
    method: 'get',
    path: '/brands/:brandId/content/:itemId/versions/:versionId/alternatives/:index/picture',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The picture of another version the writers made, drawn when it is asked for',
    handlers: [
      validate({ params: alternativeParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof alternativeParams> }>(res)
        sendPicture(
          res,
          await alternativePicture(
            deps.pool,
            brandContextOf(res).brandId,
            params.itemId,
            params.versionId,
            params.index,
          ),
        )
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/photos/:photoId/confirm',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      'Confirm a photo found on the brand website, with its product and description: it joins the library',
    handlers: [
      validate({ params: photoParams, body: confirmBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof photoParams>
          body: z.infer<typeof confirmBody>
        }>(res)
        res.json({
          photo: await confirmCandidate(deps.pool, deps, {
            brandId: brandContextOf(res).brandId,
            actorId: principalOf(res).userId,
            photoId: params.photoId,
            title: body.title === undefined ? null : photoWord(body.title, TITLE_MAX, 'title'),
            subject: photoWord(body.subject, SUBJECT_MAX, 'product'),
            alt: photoWord(body.alt, ALT_MAX, 'description'),
          }),
        })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/photos/:photoId/discard',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Throw away a photo found on the brand website that the owner did not want',
    handlers: [
      validate({ params: photoParams, body: emptyBody }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof photoParams> }>(res)
        await discardCandidate(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          photoId: params.photoId,
        })
        res.json({ ok: true })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/photos/import',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      "Ask for the product photos of a page (or one picture) on the brand's own website; the worker looks, the owner confirms each one",
    handlers: [
      validate({ params: brandParams, body: importBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof importBody> }>(res)
        const made = await requestImport(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          url: body.url,
        })
        res.status(202).json({ import: made })
      },
    ],
  })

  // Registered last of the photo routes: the isolation tests call every route in order in the person's own brand,
  // and this one removes the photo the earlier routes use.
  table.add({
    method: 'delete',
    path: '/brands/:brandId/photos/:photoId',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Delete, for good, a photo that was taken out of use, when no post was made with it',
    handlers: [
      validate({ params: photoParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof photoParams> }>(res)
        await deleteRetiredPhoto(deps.pool, deps, {
          brandId: brandContextOf(res).brandId,
          actorId: principalOf(res).userId,
          photoId: params.photoId,
        })
        res.json({ ok: true })
      },
    ],
  })

  // Where this brand's product pictures are kept when that is not its own website: set by the platform owner only.
  const imageHostBody = z.strictObject({ host: z.string().max(300).nullable() })
  table.add({
    method: 'put',
    path: '/brands/:brandId/photos/image-host',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary:
      'Set or clear the one host, besides the brand’s own website, that its product pictures may be read from (platform owner only)',
    handlers: [
      validate({ params: brandParams, body: imageHostBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof imageHostBody> }>(res)
        res.json(
          await setImageHost(deps.pool, deps, {
            brandId: brandContextOf(res).brandId,
            actorId: principalOf(res).userId,
            host: body.host,
          }),
        )
      },
    ],
  })
}

// The worker's side. It is the only part of the platform that reaches the internet; the core queues the request,
// takes each picture in as an upload (all checks again), and records the result.
export function registerPhotoWorkerRoutes(table: RouteTable, deps: PhotoRouteDeps): void {
  table.add({
    method: 'post',
    path: '/worker/photo-imports/claim',
    access: { kind: 'worker' },
    summary: 'The worker takes the next waiting website import, with the host it may read',
    handlers: [
      validate({ body: emptyBody }),
      async (_req, res) => {
        res.json({ import: await claimImport(deps.pool, deps) })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/worker/photo-imports/:importId/candidates',
    access: { kind: 'worker' },
    summary:
      'The worker hands over one picture it found, as the raw body, with its address in X-Source-Url and the brand in X-Brand-Id',
    handlers: [
      validate({ params: importParams }),
      rawBody,
      async (req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof importParams> }>(res)
        const sourceUrl = headerText(req, 'x-source-url')
        if (sourceUrl === undefined || sourceUrl === '')
          throw new AppError(400, 'address_refused', 'Send the picture’s address in X-Source-Url.')
        const brand = brandHeader.safeParse(headerText(req, 'x-brand-id'))
        if (!brand.success) throw new AppError(400, 'brand_needed', 'Send the brand in X-Brand-Id.')
        res.json(
          await acceptCandidate(deps.pool, deps, {
            brandId: brand.data,
            importId: params.importId,
            sourceUrl,
            bytes: bodyOf(req),
          }),
        )
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/worker/photo-imports/:importId/finish',
    access: { kind: 'worker' },
    summary: 'The worker says an import is finished, or failed, with a plain sentence for the owner',
    handlers: [
      validate({ params: importParams, body: finishBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof importParams>
          body: z.infer<typeof finishBody>
        }>(res)
        await finishImport(deps.pool, deps, {
          brandId: body.brandId,
          importId: params.importId,
          failed: body.failed,
          message: body.message,
        })
        res.json({ ok: true })
      },
    ],
  })
}
