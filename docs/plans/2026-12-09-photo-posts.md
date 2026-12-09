# Photo posts Implementation Plan

> Built test-first (each task: failing test, run it, code, run it green). Nothing runs on the laptop: tests run on the development server (`/opt/mkt-dev/run.sh`, browser suite `/opt/mkt-dev/server-run-browser.sh`).

**Goal:** Posts for a brand such as 11oils are built on the brand's real photos, not on text cards. The owner puts photos in a library (upload, or import from the brand's own website with a confirm step); the post picture is the photo with the headline on a legible band; the approver sees it is a real photo; a photo can be replaced as a new version.

**Why now:** On 2026-12-09 the owner rejected text-only cards ("plain text, no graphics") and approved the use of the photos on 11oils.com. R41 (M9 numbering aside) in the M13/M14 notes left the photo template unwired because there was no asset store.

**Architecture:** One new brand table pair (`app.brand_photo`, `app.photo_import`, migration 0035; bytes in Postgres like `brand_document`, capped). Pure rules (magic bytes, metadata strip, address rules, product-image discovery, subject matching, the photo template) live in `@mkt/shared`. Core owns the library routes, the import queue and the choice of photo when a post is made. The worker is the only thing that reaches the internet (it already has TCP 443 to public addresses only, so no firewall change): a small poller claims an import, fetches the pages with an SSRF-safe fetcher and hands each candidate image back to the core, which validates everything again.

## Tasks

1. **Shared rules** (`packages/shared/src/photo.ts`): `sniffPhoto` (magic bytes and size of the picture), `stripPhotoMetadata` (JPEG, PNG, WebP, lossless), `isPublicIPv4`, `ownSiteHost`, `photoUrlProblem`, `productImageUrls` (og:image and JSON-LD Product image, at most 6), `choosePhoto` (subject match). Tests first for each.
2. **The photo template** in `post-visual.ts`: cover-fill the frame, a solid brand-colour band with a fade above it, headline and subline in the brand's text colour, brand name small, 4:5 for Instagram; data URL only. Variant gets `photoId`, the copywriter input gets `photos` (id, subject, alt).
3. **Migration 0035** and its schema test: `brand_photo`, `photo_import`, forced RLS, a delete guard, `app.brands_with_photo_imports()`. Rollback counts in the older schema tests go up by one.
4. **Core library**: add (upload and confirm), list, file, edit, retire, audit words; routes; cross-brand and route tests.
5. **Import**: request (own host only), worker claim, candidate intake, finish; worker fetcher and poller (SSRF refusals tested with an injected resolver and transport).
6. **Wiring**: the copywriter job gets `photos`; the post's picture uses the chosen photo; a post with no photo for its product gets a plain warning; Today shows "No photo yet".
7. **Replace the photo**: `POST /content/:itemId/post-photo` makes a new version through the edit path (new hash).
8. **Dashboard**: Photos screen (upload, import and confirm, retire), post preview label, replace control, Today warning; phone layout.
9. **Agent files** (copywriter v2: `photoId`): flagged, not released.
10. **Browser spec**, then docs: `docs/progress.md` rulings R102 on, `docs/operations.md` "Production steps at the end of the photo-posts work".

## Review focus

- A hostile file or address: magic bytes decide the type, metadata is stripped, size and count are capped, the import follows no redirect off the brand's own host, resolves to public addresses only and runs through the worker.
- Brand isolation: forced row security on both tables; the core never returns another brand's photo id.
- The wrong photo: a model's pick is used only when the photo's subject is named in the post's own facts, topic or headline; otherwise the post falls back to the text card with a warning.
