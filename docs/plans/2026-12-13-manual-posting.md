# Manual posting hand-off (version 1 of "publishing")

Date: 2026-12-13. Branch `manual-posting`, from main at 05b3798.

## The decision

The owner decided on 2026-12-13: nothing goes to Meta or any other platform for now. The goal is a working
product at the earliest. Version 1: the platform plans, writes and checks posts, the owner approves them, and
the platform hands the owner the finished picture and the finished words. The owner posts by hand, then marks
the post as posted. Everything that sends to a platform (the connector, the outbox, compliance profiles,
migrations 0037 to 0039 of the paused branch `m15-publishing`) stays out. No real platform is contacted by
anything in this milestone.

## What the owner sees

1. **An approved post shows a "Ready to post" panel** at the top of its review screen, above the action bar.
   It holds, in this order:
   - the picture to download, at the size the post was drawn for (Instagram 1080 by 1350, the other channels
     1080 by 1080, as the post's own layout already chooses), one button: **Download the picture**;
   - the whole text in one box with one button: **Copy the caption** (caption, then the call to action, then
     the hashtags, exactly what the approval covered; the call to action is not repeated when the caption
     already holds it);
   - **Copy the link**, only when the post has a link (the payload's `links`, else the one web address found in
     the caption or the call to action);
   - three plain steps for the channel: "1. Open Instagram and make a new post. 2. Upload the picture you
     downloaded. 3. Paste the caption."
   - **I posted it** (the only primary button). It opens a small form: the date and time (now, India time) and
     an optional link to the post; **Save**.
2. **Marked as posted.** The panel is replaced by a calm "Posted on 14 Dec, 6:40 pm" line, the link to the live
   post when given, and **Not posted after all** (a small button). Undo returns the post to ready, nothing else
   changes.
3. **Today** gets, below "waiting for you", a list **Ready to post** (the owner's daily to-do): picture,
   channel, planned day, **Open**. A post whose planned day has passed says, gently, "The day for this one has
   passed. Post it when you can." Under it a short **Posted lately** line list (the last seven days, at most
   five). **Calendar** shows the three states per slot: *Waiting for you*, *Ready to post*, *Posted*, and the
   same gentle note on a ready slot whose day has passed.
4. The inbox and the item header call the state "Posted" (the database value is `published`, see R167).
5. A post that is changed after approval goes back to waiting exactly as before (undo approval, edit, ask for
   changes); a **posted** post cannot be changed or taken back until the owner presses *Not posted after all*.

## States

Version state (existing enum, no new value): `approved` is "Ready to post"; `published` is "Posted";
`awaiting_approval` is "Waiting". Two new moves in `app.version_state_transition`: `approved -> published` (the
owner marked it) and `published -> approved` (not posted after all). Nothing else moves. The slot view
(`slot-view.ts`) gets one new value, `posted`, for a slot whose current version is `published`.

## Data

Migration **0037_manual_posting** (the only one; it takes the number the paused branch also holds, which that
branch renumbers when it resumes):

- the two transitions above;
- table `app.manual_post`: `id`, `brand_id`, `content_item_id`, `content_version_id`, `posted_at` (when the owner
  says they posted), `post_link` (optional, https only, up to 500 characters), `recorded_by`, `recorded_at`,
  `undone_at`, `undone_by`. Forced row security by brand like every brand table; one live record per version
  (partial unique index where `undone_at is null`); the app role may select, insert, and update only
  `undone_at` and `undone_by`; a record is never deleted. A trigger refuses any other change.
- down: versions in `published` return to `approved`, the table and the two transitions go.

No approval, hash or version row is touched. The version's payload, hash and approval stay exactly what they
were; the state move and the record are written in one transaction with two audit entries (`content.state_changed`
and `content.marked_posted` or `content.unmarked_posted`).

## API (core)

- `POST /brands/:brandId/content/:itemId/versions/:versionId/mark-posted` body `{ hash, hash_scheme, postedAt?,
  link? }`; permission `approve_content` (the people who may approve); only a social post whose version is the
  current one and is `approved`; the hash must be the version's (409 `stale_hash`).
- `POST .../versions/:versionId/unmark-posted` body `{}`; permission `approve_content`; only a `published`
  version with a live record.
- `GET .../versions/:versionId/post-picture` (`view_content`): the picture drawn to a PNG by `renderPostMedia`
  (R165), `content-disposition: attachment`, no sniffing, private cache.
- The item read carries, on a version, `manualPost` (`postedAt`, `link`, `recordedBy`) when it has a live
  record; `GET content/today` carries `ready` and `posted` lists.

## Rulings (numbers continue after R164 on main; R165 and R166 are the paused branch's, see R165 below)

- R165 (taken from `m15-publishing`, commit 96f70da, unchanged in substance): the post picture is rasterized by
  `@resvg/resvg-js` with `sharp` to make photos readable and fonts kept in the repository. Only the rasterizer,
  the fonts and the text-width table come over; the stored-picture table and the public address route stay on
  the paused branch because they need its migration 0038.
- R167 "Posted" is the existing `published` version state, not a new enum value. Adding an enum value cannot be
  used in the migration that adds it and cannot be taken off in the down migration. `published` already means
  "it is out" to every rule that matters (an out post is not invalidated, not stopped, not re-approved). When
  sending to platforms is built later, its own record says how it went out; this record says it was by hand.
- R168 The record is a table of its own (`app.manual_post`), kept after an undo (`undone_at`), so the audit story
  is complete and a second marking after an undo is a new row.
- R169 Only the people who may approve may mark or unmark (`approve_content`); a viewer sees the panel text but
  no buttons. A strategy brief is never markable (a post only).
- R170 Marking names the hash that was shown (like approving), so what the owner posted is the version on the
  screen. A post that was changed, undone or replaced since is refused with `stale_hash` and the screen reloads.
- R171 A posted post is closed: no edit, no undo of approval, no stop of its slot, no new picture until "Not
  posted after all". Its slot cannot be planned over (it stays live for the replan rule).
- R172 The date and time default to now; they may be in the past, not more than a minute in the future, and not
  before the version was approved. India time on screen, an instant in the database.
- R173 The picture to download is drawn from the post's stored picture by the same rasterizer for every channel;
  its size is the one it was drawn in: 1080 by 1350 on a photo for Instagram, 1080 by 1080 otherwise (a post with
  no photo is a square text card). No new picture is made at download time.
- R174 The post link is read, never invented: `links[0].url` of the payload, else the single web address in the
  caption or call to action; two different addresses mean no link button (the checks already refuse two).
- R175 Overdue "ready to post" is a gentle note, never an alert: no notification, no overdue-approval machinery.
  A ready post is late when its planned day (India) is before today.

## Out of scope

Sending to any platform, scheduling, connections, tokens, compliance profiles, rights, the outbox, retries,
analytics, a "posted" record for anything but a social post, reading the post back from a platform.

## Deploy notes

The core image gains `sharp` and `@resvg/resvg-js` (prebuilt, no install script) and the font files; it must be
rebuilt. One additive migration (0037), deploy when idle. No agent file changed, so no release.
