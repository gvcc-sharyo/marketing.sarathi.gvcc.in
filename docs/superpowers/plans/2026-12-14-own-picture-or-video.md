# Own picture or video on a post: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner puts their own picture or video on a post in one step from the post itself; it becomes a new, re-checked, re-approved version that Ready to post then offers for download.

**Architecture:** Reuse the existing finished-picture path for images (`useFinishedPicture`: new version, `recheck`, new hash). Add a video path beside it: bytes in a new brand-isolated table `app.post_video`, the version's `visual` asset carries a `video/*` media type and `provenance.visual.video = true`. One new upload route takes the raw file (image or video, decided by its bytes). The dashboard gets one `OwnMedia` control used on the review screen and in Ready to post, plus a player and a video download route (with Range support).

**Tech Stack:** TypeScript monorepo, Express core (`apps/core`), Next.js dashboard, Postgres with forced row security (`packages/db`), vitest, Playwright e2e on the dev server.

**Spec:** `docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md` (approved 14 Dec 2026). Related: `docs/plans/2026-12-13-manual-posting.md`.

## Global Constraints

- Build, test and run ONLY on the dev server (`/opt/mkt-dev/run.sh "<cmd>"`, rsync the project to `/opt/mkt-dev/marketing`, `/opt/mkt-dev/server-run-browser.sh "npm run e2e"`). Never on PROD-C or the laptop.
- Video: MP4, MOV, WebM; at most 100 MB (`100 * 1024 * 1024` bytes); stored as is, no re-encoding; type decided by the file's bytes, never its name or declared type.
- Images: JPEG, PNG, WebP at most 3 MB, via the existing `checkPicture(bytes, 'finished')`; a shape other than the channel's (4:5 or 1:1, see `aspectOf(channel)`) is refused, not cropped.
- Alt text (the owner's description) is required, at most `ALT_MAX` (300) characters, and is what the headline check reads (as for finished pictures).
- Every new table: `brand_id`, forced row security with the `brand_isolation` policy like `app.manual_post`; listed everywhere `app.manual_post` is listed (isolation catalog, content-tables, auth-schema counts, restore-check) .
- Approval rules unchanged: needs `approve_content`; `stale_hash` check; only `awaiting_approval` or `check_failed` posts change; a posted post is closed (R171). Nothing is ever sent to a platform.
- Migration number `0038` with a working `-- Down Migration`.
- Plain-words owner copy lives in `apps/dashboard/src/screens/posting-words.ts`. Commits end with the two attribution lines from the session reminder.

## Review Focus

- File with the wrong type but a video name (e.g. a PDF named `x.mp4`): refused with `unsupported_type`, nothing stored.
- Empty file, and a file one byte over 100 MB: refused with `too_large` / `unsupported_type`, no partial row.
- The same video uploaded twice: second use reuses the stored bytes (same sha256), no error, no duplicate row.
- Post changed while the owner chose a file: `409 stale_hash`, nothing stored as a new version.
- Safari-style `Range: bytes=0-1` request on the video route answers `206` with `Content-Range`; a bad range answers `416`.
- Owner's own video on an already approved post: approval is undone first, then the new version waits for approval; if the apply fails the post is left un-approved on its old version and the screen says so.
- Posted post: both apply and video download refuse as for pictures.

---

### Task 1: Video storage table (migration 0038)

**Files:**
- Create: `packages/db/migrations/0038_post_video.sql`, `packages/db/test/post-video-schema.test.ts`
- Modify: every list that names `app.manual_post` (find with `grep -rln manual_post packages apps docs`): `packages/db/test/content-tables.test.ts`, the isolation catalog test, `apps/ops/src/restore-check.ts` if it enumerates tables.

**Interfaces:**
- Produces: table `app.post_video (brand_id uuid, sha256 text, media_type text, byte_length bigint, bytes bytea, created_at timestamptz, primary key (brand_id, sha256))`; media_type check in (`video/mp4`, `video/quicktime`, `video/webm`); byte_length check between 1 and 104857600 and equal to `octet_length(bytes)`; forced row security policy `brand_isolation`; the app role may select and insert only (no update, no delete).

- [ ] **Step 1: Write the failing test** in `post-video-schema.test.ts` modelled on `manual-post-schema.test.ts`: `it('refuses a video row of another brand')`, `it('refuses an unknown media type')`, `it('refuses a byte_length that differs from the bytes')`, `it('does not let the app role update or delete')`, `it('down migration removes the table')`.
- [ ] **Step 2: Run** `/opt/mkt-dev/run.sh "npx vitest run packages/db/test/post-video-schema.test.ts"`. Expected: FAIL (relation does not exist).
- [ ] **Step 3: Write `0038_post_video.sql`** (up: table, checks, `enable` + `force row level security`, policy, grants; down: `drop table app.post_video`). Header comment states, like 0037, that nothing existing is altered.
- [ ] **Step 4: Update the lists** that name `app.manual_post` so the new table is covered by the isolation and column-count tests; run `npx vitest run packages/db`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): app.post_video for a post's own video (0038)`.

### Task 2: Video check and store

**Files:**
- Create: `apps/core/src/content/post-video.ts`, `apps/core/test/post-video.test.ts`

**Interfaces:**
- Produces:
  - `export const VIDEO_MAX_BYTES = 104_857_600`
  - `export type VideoMime = 'video/mp4' | 'video/quicktime' | 'video/webm'`
  - `export function checkVideo(bytes: Buffer): { mime: VideoMime; ext: 'mp4' | 'mov' | 'webm'; sha256: string }` throws `AppError(415,'unsupported_type',…)` when the bytes are not a video of those types, `AppError(413,'too_large',…)` over the cap. MP4/MOV: bytes 4..7 are `ftyp`; brand `qt  ` = MOV, anything else MP4. WebM: starts `1A 45 DF A3`.
  - `export async function storeVideo(client: PoolClient, brandId: string, bytes: Buffer, mime: VideoMime): Promise<string>` inserts `on conflict do nothing`, returns sha256.
  - `export async function readVideo(pool: Pool, brandId: string, sha256: string): Promise<{ bytes: Buffer; mime: VideoMime } | null>`

- [ ] **Step 1: Write failing tests**: `checkVideo` accepts a tiny `ftyp isom` buffer as mp4, `ftyp qt  ` as mov, `1A45DFA3…` as webm; refuses a PDF named like a video, an empty buffer, and `VIDEO_MAX_BYTES + 1`; `storeVideo` twice returns the same sha and leaves one row; `readVideo` of another brand's sha returns null.
- [ ] **Step 2: Run** `npx vitest run apps/core/test/post-video.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the four exports above in `post-video.ts` (messages in plain words, in the style of `checkPicture`).
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): check and store a post's own video`.

### Task 3: Apply the owner's file as a new version

**Files:**
- Create: `apps/core/src/content/post-own-media.ts`, `apps/core/test/post-own-media.test.ts`
- Modify: `apps/core/src/content/post-checks.ts` only if the headline check does not already read the alt for `visual.finished === true` (it does, line ~149; keep `finished: true` on a video version so it stands down the same way).

**Interfaces:**
- Consumes: `lockPost`, `recheck`, `rejectedPayload`, `PostEditTarget`, `PostRevision` (`post-edit.ts`); `createVersion`, `VersionDeps`; `checkPicture`, `addUpload`, `photoForPicture` (`photos/`); `useFinishedPicture(pool, deps, input)` (`post-finished.ts`); `checkVideo`, `storeVideo` (Task 2).
- Produces: `export async function useOwnMedia(pool: Pool, deps: VersionDeps & PhotoDeps, input: PostEditTarget & { bytes: Buffer; alt: string; fileName: string; versionId: string; hash: string }): Promise<PostRevision & { kind: 'picture' | 'video' }>`
  - Decide by bytes: `checkVideo` first; else the image path.
  - Image path: `addUpload` with kind `finished` (if the same sha is already in the library, use that photo instead of failing) then `useFinishedPicture` with `{ versionId, hash, photoId }`; refuse a picture whose shape differs from `aspectOf(channel)` with 422 `wrong_shape` naming the wanted shape (e.g. "1080 by 1350").
  - Video path: same lock, `stale_hash` and state checks as `useFinishedPicture`; `storeVideo`; payload `assets` visual entry `{ asset_id: assetIdOf(sha), sha256: 'sha256:'+sha, byte_length, media_type: mime, role: 'visual', alt }`; provenance `source: 'copywriter'`, `visual: { ...kept, headline, subline, photo: false, finished: true, video: true, videoSha256: sha, aspect }`, no `pictureSha256` (drop it), `edited: { fromVersionId, at, what: 'own_video' }`; `createVersion`, `recheck(..., failedCause: 'edit_failed_checks')`; audit `content.post_own_video_used` with `{ contentItemId, fromVersionId, number, state }`.

- [ ] **Step 1: Write failing tests** (use `post-support.ts` helpers like `post-edit.test.ts`): `it('a video makes a new version waiting for approval with the same words')`, `it('an image goes through the finished-picture path')`, `it('a stale hash is refused and stores nothing')`, `it('an approved post is refused until its approval is undone')` (409 `not_editable`), `it('a posted post is refused')`, `it('a PDF named .mp4 is refused')`, `it('missing alt is refused')`, `it('the headline check reads the alt for a video')`, `it('a picture of the wrong shape is refused')`, `it('the audit log names the action')`.
- [ ] **Step 2: Run.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement `useOwnMedia`** as specified; share small helpers with `post-finished.ts` by importing, not copying.
- [ ] **Step 4: Run** `npx vitest run apps/core/test/post-own-media.test.ts apps/core/test/post-edit.test.ts apps/core/test/photo-posts.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): use the owner's own picture or video as a new version`.

### Task 4: Routes: upload, and video file with Range

**Files:**
- Modify: `apps/core/src/routes/content.ts` (upload route), `apps/core/src/routes/photos.ts` (video file route beside `post-picture`)
- Create: `apps/core/test/post-own-media-routes.test.ts`

**Interfaces:**
- Consumes: `useOwnMedia`, `readVideo`.
- Produces:
  - `POST /brands/:brandId/content/:itemId/own-media`, permission `approve_content`, raw body parser with limit `VIDEO_MAX_BYTES + 1` (mapped to 413 `too_large` in the same words as `checkVideo`), headers `x-file-name`, `x-photo-alt`, `x-version-id`, `x-version-hash`; replies 201 with the `PostRevision` plus `kind`.
  - `GET /brands/:brandId/content/:itemId/versions/:versionId/post-video` (permission `approve_content`; item kind `social_post`, else 404; version must have `provenance.visual.video === true`): headers `Content-Type` = the stored mime, `Accept-Ranges: bytes`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; sandbox`; `?download=1` adds `Content-Disposition: attachment; filename="<brand-slug>-<channel>-v<n>.<ext>"`, else `inline`; supports a single `Range` (206 + `Content-Range`, bad range 416).

- [ ] **Step 1: Write failing route tests**: upload a tiny mp4 buffer then GET its video with and without `?download=1`; `Range: bytes=0-3` answers 206 with 4 bytes; `Range: bytes=999999-` answers 416; a non-video version answers 404; a viewer without `approve_content` is 403; cross-brand request is 404 (add the two new routes to the cross-brand route list in `cross-brand.test.ts`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Add the two routes** (the route-table registry may also list every route in a test snapshot: update it).
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): upload route and video file route for a post's own media`.

### Task 5: Dashboard: the control, the player and the download

**Files:**
- Create: `apps/dashboard/src/screens/OwnMedia.tsx`
- Modify: `apps/dashboard/src/screens/ReadyToPost.tsx`, `PostReview.tsx` (or `PostPreview.tsx`, wherever the phone-frame picture is drawn), `posting-words.ts`, `post-ready.ts` (`postingSteps(channel, isVideo)`: "Upload the video you downloaded."), `apps/dashboard/src/api/schemas.ts` (provenance `visual.video`)
- Test: `apps/dashboard/src/screens/own-media.test.ts` (words and step text), `apps/dashboard/e2e/own-media.spec.ts`

**Interfaces:**
- Consumes: routes of Task 4 and the existing undo-approval action in `item-actions`.
- Produces: `export function OwnMedia(props: { brandId: string; itemId: string; version: Version; approved: boolean; onDone: () => void })`: a button "Use my own picture or video"; a file input (accept `image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm`), a required "Describe it in a sentence" field, progress while uploading, plain-words errors from the reply. When `approved`, a first line "This post is approved. Using your own file takes the approval back, and you approve the new version." and the undo call runs before the upload.
- Ready to post: when `provenance.visual.video` the preview is `<video controls playsInline preload="metadata" src=".../post-video">`, the size line says "Your own video, posted as it is", and the download link is "Download the video" with `?download=1`; the picture size line is unchanged otherwise.

- [ ] **Step 1: Write failing tests**: unit for the new wording and `postingSteps(channel, true)`; e2e `own-media.spec.ts`: on a waiting post, choose a generated tiny mp4 and an alt, see "Version 2", approve, and see the `<video>` and "Download the video" in Ready to post; on an approved post the warning line shows and the old approval is undone first; phone project too.
- [ ] **Step 2: Run** the unit test (FAIL) and `E2E_REUSE_BUILD=0 /opt/mkt-dev/server-run-browser.sh "npm run e2e -- own-media"` (FAIL).
- [ ] **Step 3: Implement** the component and the two screen changes; keep files focused (the new control in its own file).
- [ ] **Step 4: Run** unit, e2e (both projects), `npm run lint`, `npm run typecheck`, `npm run format:check` on the dev server. Expected: all pass.
- [ ] **Step 5: Commit** `feat(dashboard): use my own picture or video, with a player and download`.

### Task 6: Proxy limit, operations notes, rulings, full verify

**Files:**
- Modify: `infra/prod/proxy/marketing.caddy` (add a third named matcher for `POST …/content/<uuid>/own-media` at `101MiB`, and exclude it from `@notDocumentUpload`), `docs/operations.md` (own media section and the production steps: deploy the site file with validate + restart BEFORE the first video upload; migration 0038 is one new table), `docs/progress.md` (rulings R176+: upload is a new version; video stored as is by bytes; Range support; no transcoding), `docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md` (status: built)
- Check (do not assume): whether the existing finished-picture upload (3 MB, `POST /brands/<id>/photos`) already passes the proxy's 1 MiB cap on the live host; if it does not, record it in the operations notes and give that route the same kind of matcher.

- [ ] **Step 1: Edit** the Caddy template and run its existing config test (find with `grep -rn "request_body" infra apps --include=*.test.*`); add a test case for the new path if that test lists paths.
- [ ] **Step 2: Write the docs** (plain words; the owner steps for production: backup, `deploy.sh`, smoke, firewall check).
- [ ] **Step 3: Full verification on the dev server:** `npm run lint && npm run typecheck && npm test` and `npm run e2e` (both projects). Expected: everything passes, e2e count one spec higher than the 27 before.
- [ ] **Step 4: Commit** `docs: own picture or video operations and rulings`; open the PR with `gh`, merge when green (owner's standing yes for push and merge once verified).
- [ ] **Step 5: Stop before deploying.** Deploying to PROD-C is a separate yes from the owner.
