# Use my own picture or video on a post (design)

Status: approved by the owner 2026-12-14; built on branch `own-media` (rulings R176 to R182 in docs/progress.md).

## Intent
The owner wants to put their own image or video on a post instead of the drawn picture, then post it by hand
(manual posting, PR #49). Why: real footage and photos beat drawn pictures for some posts, and video has no path today.

## What exists already (found in the code)
- The brand photo library already takes the owner's finished pictures (upload with kind `finished`) and
  `POST /brands/:brandId/content/:itemId/post-finished-picture` (`useFinishedPicture`) makes a NEW version
  with that picture exactly as it is, runs the code checks again, and needs approval of the new hash.
- It works only while the post is `awaiting_approval` or `check_failed`, and only from a library picture, so the
  owner must upload to the library first and then pick it. An approved post must first be un-approved.
- No video anywhere. `short_video` exists as an unused content kind. Uploads of PDFs go to 100 MB.
- Ready to post downloads a PNG drawn from the stored SVG (`postPictureDownload`).

## Approaches
- A (picked by the owner's "proceed", my recommendation): the owner's file becomes a new version through the existing
  path (checks, new hash, re-approval). Keeps "what you approve is what you post" and the audit log honest.
- B: attach the file after approval with no new approval. Rejected: breaks the approval-by-hash guarantee (R-series
  approvals) and nothing checks the file.
- C: images only first. Folded into A as step 1 (images are mostly done), video as step 2.

## Design (A)
1. Upload from the post itself. On the review screen of a waiting post, and in Ready to post as "Use my own picture or
   video": choose a file, it uploads and is applied in one step. For an approved post the button first asks to undo
   the approval (existing `undoApproval`), then applies. Reuses the library upload route and `useFinishedPicture`.
2. Images: JPEG, PNG, WebP (same limits as library finished pictures). Check shape against the channel (4:5 or 1:1);
   a wrong shape is refused with a plain sentence rather than cropped.
3. Video (new): MP4, MOV, WebM up to 100 MB, stored as is, no re-encoding. New migration (0038): store the file bytes
   with sha256, media type, byte length, brand row security like `post_picture`. Content kind stays `social_post`;
   the visual asset has role `visual` and a video media type. Payload carries the asset ref and alt text.
   Checks for video: type by file signature (not the file name), size, non-empty alt text; no pixel analysis.
4. Ready to post: when the visual is a video, show a `<video controls>` preview and a "Download the video" link
   (original bytes, original type, filename `<brand>-<channel>-v<n>.<ext>`) from a new route beside
   `post-picture`, same headers (attachment, nosniff, no-store). The steps text says "Upload the video".
5. Review screen: video shown with a player in place of the phone-frame picture; Approve works as today.
6. Manual posting rules unchanged: posted posts stay closed (R171), approve_content permission, stale-hash check.

## Goals / non-goals / anti-goals
Goals: images and video from the owner, checked, approved, downloadable. Non-goals: editing, trimming, thumbnails,
transcoding, sending to platforms (M15 stays paused). Anti-goal: any path where the posted file differs from the
approved hash.

## Constraints
Dev server only for building and tests (standing rule). Migration number 0038 is free on main; the paused M15 branch
must renumber when it resumes. Deploy by the manual method, with a backup first.

## Open calls (mine, owner can change)
- 100 MB cap for video (same as PDFs); Instagram/Facebook limits are checked by the owner's platform at posting.
- Video preview is the browser's own player; no poster frame.
- Size: a project of about 8 tasks (route, migration, checks, download route, two screens, tests, docs).

## Approval needed
Approve this design (or say what to change), then I write the plan and build on the dev server.
