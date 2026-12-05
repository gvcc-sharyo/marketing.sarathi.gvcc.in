# Milestone 14: Approval Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner opens Home and sees a Today block: one card per post waiting, each with its picture, a one-line summary and the check result, with Approve and Look closer; one button approves every post that passed; a post can be read in a phone frame, edited (and re-checked by code), undone while nothing has been sent; and a week calendar lets the owner stop a slot or move it to another day.

**Architecture:** No new agent. The core gains a Today read, a post edit that runs the code checks again, an undo of an approval, a bulk approval, slot stop/move/restart, and two small settings (bulk kinds per brand, post colours per brand). The dashboard gains the Today block, a calendar screen, tabs and a phone frame in the post review, and an edit form for posts. Everything reuses the version state machine, `approve`, `lockForDecision`, the audit log and the M13 slot table. Nothing publishes (M15).

**Tech Stack:** TypeScript, zod in `@mkt/shared`, Vitest with the real Postgres stack, React dashboard (tests use `renderToStaticMarkup`, interaction tests in `screens-interaction.test.tsx`), Playwright browser suite.

**Spec:** `docs/specs/2026-12-04-phase-3-content-publishing.md` (5.6, 6, decisions P3-3 and P3-6). App flow 5.6 (approving several items at once, edit), 5.8 (calendar approval), 4.1 (Home). Progress: M13 section, rulings R32 to R37 and its "Known and deferred" list.

## Facts I could not find (the implementer reads these first)

- Nothing writes `app.asset` and there is no file store for photos (`storage_key` is only in migration 0003). So no upload and no photo wiring in M14 (Ruling R41).
- The brand profile has no colour key (`PROFILE_KEYS` in `packages/shared/src/research.ts`) and research does not look for colours. The "approved profile" cannot supply colours today (R40).
- Nothing moves a user-edited version out of `draft`: the generic `POST /content/:itemId/versions` only calls `createVersion`. For a `social_post` the edit must therefore run the checks itself (Task 3). Whether the existing summary kind has the same gap was not checked; not touched here.
- The exact export names in `apps/core/test/support.ts`, the dashboard's `screens-interaction.test.tsx` helpers and `stack.ts` control routes were not read in full; read them before writing tests.
- `docs/mockups/home.html`, `calendar.html` and `item.html` were not opened; read them for layout only.
- The column holding a document's display name is `brand_document.file_name` (seen); the join from a fact's `source_ids` to `research_source.address` / `document_id` is assumed to be as in the facts screens.
- `app.version_state_transition` has no `approved -> awaiting_approval` row. R38 avoids needing one.

## Global Constraints

- Nothing runs on the laptop. Tests run on the dev server (`/opt/mkt-dev/run.sh`, browser suite `/opt/mkt-dev/server-run-browser.sh`), synced with `rsync` (no `node_modules`). The dev environment is on PROD-C, which also serves live marketing: one `verify` at a time, never prune Docker, never touch `/opt/mkt` or `mkt-*` production containers. Server addresses never enter the repo.
- Content versions are immutable; an edit or an undo makes a new version. An approval names the hash of the version on screen (`approveShown`).
- Lock order: brand row `for share` first (`shareBrandRow`), then job rows, then content rows, then `approval_request`, then the audit chain. `apps/core/test/lock-order.test.ts` must pass and gains the new paths.
- A model never writes anything in this milestone; every check here is plain code.
- Plain words in all user-facing text; one next action per card; every screen fits a phone (`expectNoHorizontalScroll`). Times in IST in notes.
- Never bulk: `strategy_brief`, `campaign`, `ad`, `correction`, and any kind for budgets, contracts or verified facts (they are not content kinds, so they can never reach the bulk route). The bulk list can only hold `social_post` or `article`.
- Commit messages end with the attribution lines the session gives. `npx prettier --write` on changed files and `npm run verify` before a task is done.

## Review Focus

- Bulk approval approves each post against its own hash; one that changed, was already decided or is not bulk-allowed is skipped and reported, and the rest still go through.
- An edited post never reaches `awaiting_approval` without the four code checks passing on the new text; the approval is against the new version's hash, never the old one.
- "Undo" works only while the version is `approved` (nothing sent); after M15 schedules it, the route refuses with a plain message.
- A late result for a stopped slot writes nothing; stopping a slot closes its waiting version and its approval request.
- The Today and calendar screens never show a raw error, an id or an internal name; a viewer sees the calendar but no Approve.
- The generic edit route refuses a `social_post`.

## File Structure

- Create `packages/db/migrations/0034_approval_experience.sql`.
- Create `apps/core/src/content/post-edit.ts` (edit, recheck, undo), `bulk.ts`, `slots.ts` (stop, move, restart), `today.ts`; routes `apps/core/src/routes/content-today.ts`, `content-slots.ts`, `post-colours.ts`; modify `routes/content.ts`, `routes/content-plan.ts`, `routes/approval-settings.ts`, `approvals/settings.ts`, `content/post-checks.ts`, `content/plan-results.ts`, `content/plan-due.ts`.
- Modify `packages/shared/src/post-visual.ts`, `social-post.ts`, `index.ts`.
- Create dashboard `screens/Today.tsx`, `Calendar.tsx`, `PostEditForm.tsx`, `today-words.ts`, route `app/(app)/b/[brand]/calendar/page.tsx`; modify `BrandHome.tsx`, `HomeBlocks.tsx`, `PostReview.tsx`, `PostPreview.tsx`, `ItemReview.tsx`, `ItemScreen.tsx`, `item-actions.ts`, `ApprovalSettings.tsx`, `BrandSettings.tsx`, `frame/SideMenu.tsx`, `api/schemas.ts`, `content-words.ts`, `Content.tsx`, `styles/globals.css`.

---

### Task 1: Migration 0034 and the settings that need it

**Files:** Create `packages/db/migrations/0034_approval_experience.sql`; tests `packages/db/test/approval-experience-schema.test.ts`; update catalog tests only if they require it.

**Interfaces:**
- `app.approval_setting.bulk_kinds text[] not null default array['social_post']` with a check that every element is in `('social_post','article')`.
- `app.brand.post_colours jsonb null` (null means the defaults), `app.brand.auto_plan_note text null` (why the weekly tick last refused; cleared when it plans).
- Down: drops the three columns. Takes brief locks on `app.brand` and `app.approval_setting`; deploy when idle (as 0032).

- [ ] **Step 1: Write failing tests**: a new brand's setting row has `bulk_kinds = {social_post}`; updating it to `{strategy_brief}` is refused by the check; `post_colours` and `auto_plan_note` default null and can be set by `mkt_app`; the isolation catalog still passes.
- [ ] **Step 2: Run, see them fail** (`/opt/mkt-dev/run.sh "npx vitest run packages/db/test/approval-experience-schema.test.ts"`).
- [ ] **Step 3: Write the migration** (Up and Down).
- [ ] **Step 4: Run** `npx vitest run packages/db`: pass.
- [ ] **Step 5: Commit** `feat: bulk kinds, post colours and the plan note per brand`.

### Task 2: Shared rules: colours, photo template, post edit, provenance

**Files:** Modify `packages/shared/src/post-visual.ts`, `social-post.ts`, `index.ts`; tests `packages/shared/test/post-visual.test.ts`, `social-post.test.ts`.

**Interfaces:**
- `contrastRatio(a: string, b: string): number` (WCAG, hex `#rrggbb`) and `coloursProblem(c: PostColours): string | null` returning plain words when text on background is under 4.5 or a value is not `#rrggbb`.
- `renderPostSvg` gains `photo?: {mediaType: 'image/jpeg'|'image/png'; base64: string} | null`. With a photo (at most 400,000 base64 characters, else it is ignored): the photo fills the top 60 percent as an `<image href="data:...">` with `preserveAspectRatio="xMidYMid slice"`, the headline sits on a solid band of the background colour below. Without one, output is byte-identical to today. Nothing is fetched.
- `postEditSchema = z.strictObject({caption: shown(CAPTION_MAX), hashtags: z.array(oneLine(40)).max(8), callToAction: oneLine(120)})` (exported, same limits as `variantSchema`).
- `PostProvenance` shape exported as a type for the core and mirrored in the dashboard's `postProvenance`: adds optional `visual: {headline, subline, colours: 'brand'|'default', photo: boolean}`, `edited: {fromVersionId, at}` and `undoneFrom: versionId`; each alternative may carry `visual_svg`; each fact may carry `sources: string[]`.
- `NEVER_BULK_KINDS` and `BULK_KINDS = ['social_post','article']`.

- [ ] **Step 1: Write failing tests**: `contrastRatio('#000000','#ffffff')` is 21 and `coloursProblem` refuses white on `#eeeeee` and `red`; `renderPostSvg` without photo equals the M13 output for the same input (snapshot taken first); with a 1x1 PNG it contains one `<image` and parses as XML; an oversized photo is ignored; a headline containing `<script>` stays escaped in both templates; `postEditSchema` refuses a caption of 2201 characters, a hashtag with a line break and an empty call to action.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run packages/shared` and `npm run typecheck`: pass.
- [ ] **Step 5: Commit** `feat: brand colours check, photo template and post edit schema`.

### Task 3: Edit then re-check, and undo (core)

**Files:** Create `apps/core/src/content/post-edit.ts`; modify `content/post-checks.ts`, `content/plan-results.ts`, `routes/content.ts`, `routes/approvals.ts`; tests `apps/core/test/post-edit.test.ts`, `post-undo.test.ts`, extend `lock-order.test.ts`.

**Interfaces:**
- `variantOfPayload(payload, provenance): PostVariant` in `post-checks.ts`: caption, hashtags, call to action from the payload, `factIds` from `fact_refs`, headline and subline from `provenance.visual` (M14 writes it), else the part of `title` after `post: `.
- `editPost(pool, deps, {brandId, itemId, actor, role, edit})`: `shareBrandRow`, lock the item, read the current version (must be `awaiting_approval` or `check_failed`; else 409 `not_editable`), build the next payload on the server from the current one with the three edited fields (client cannot change facts or picture), `createVersion` (created by the user; provenance copies `visual_svg`, `visual`, `facts`, `alternatives`, drops `scores` and `reason`, adds `edited`), `moveState` to `in_checks`, run `postChecks` with `checkContext` (extract `checkContext` from `plan-results.ts` and export it), write the `check_result` rows, then `awaiting_approval` (cause `checks_passed`) or `check_failed` (cause `edit_failed_checks`), and `staleCitation` as the director path does. Returns `{versionId, number, state, failed: string[]}` (plain reasons). Audits `content.post_edited`. The slot keeps its state (it reads the version).
- `undoApproval(pool, deps, target)`: `lockForDecision`; requires state `approved` else 409 `cannot_undo` ("This post has already been sent or scheduled and can no longer be taken back."); inserts `app.approval_invalidation` (reason `undone`) for the approval; `createVersion` with the same payload and provenance plus `undoneFrom`, which supersedes the approved version; runs the same recheck; audits `approval.undone`. The old approval row stays as history.
- Routes: `POST /brands/:brandId/content/:itemId/post-edit` body `postEditSchema` (permission `approve_content`; kind must be `social_post`, else 400); `POST .../versions/:versionId/undo` (same permission, same role rules). The generic `POST .../versions` refuses `social_post` with 409 `use_post_edit`.
- `writePost` (M13) also stores `visual`, a rendered `visual_svg` per alternative, fact `sources` (research source address, document `file_name`, or "Your own word" for an owner statement), and renders with the brand's `post_colours` (fallback defaults, `colours: 'brand'|'default'`). This closes the M13 deferred item "brand colours are not passed to the picture".

- [ ] **Step 1: Write failing tests**: editing a clean caption makes version 2 in `awaiting_approval` with four passing check rows and the old version `superseded`; approving version 1's hash afterwards gives 409 `stale_hash` and approving version 2's hash works; an edit adding "DM us" (call to action differs) ends `check_failed` with `one_call_to_action` failed and the reason in `failed`; an edit with a forbidden word from `safety_rule` fails `forbidden_list`; an edit after a cited fact is retired fails `facts_current`; a viewer gets 403; the generic route refuses a post with `use_post_edit`; the edit cannot change `fact_refs` (extra body keys are refused); undo of an approved post creates a new waiting version with the same caption and the approval invalidated, a second undo of the (now waiting) post gives 409; undo of a `scheduled` version gives `cannot_undo`; a post written with colours set renders them in `visual_svg`, and without them uses `DEFAULT_POST_COLOURS`; alternatives carry a picture and facts carry sources.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Keep every query inside `withBrand`; lock order as in Global Constraints.
- [ ] **Step 4: Run** `npx vitest run apps/core` (includes lock-order), `npm run typecheck`, `npm run lint`: pass.
- [ ] **Step 5: Commit** `feat: edit a post and check it again, and undo an approval`.

### Task 4: Bulk approval, approval settings, colours (core)

**Files:** Create `apps/core/src/content/bulk.ts`, `routes/post-colours.ts`; modify `approvals/settings.ts`, `routes/approval-settings.ts`, `routes/content.ts` (route registration order: before `/content/:itemId`), `api.ts`; tests `bulk.test.ts`, `approval-settings.test.ts` (extend), `post-colours.test.ts`.

**Interfaces:**
- `ApprovalSettings` gains `bulkKinds: string[]`; `PATCH` accepts `bulkKinds` (subset of `BULK_KINDS`, else 400); audited in the existing `approval_settings.updated`.
- `POST /brands/:brandId/content/approve-bulk` body `{items: {itemId, versionId, hash, hash_scheme}[]}` (1 to 50), permission `approve_content`. For each: kind must be in the brand's `bulk_kinds` (else skipped `not_bulk`), then `approve` in its own transaction. Reply `{approved: {itemId, approvalId}[], skipped: {itemId, code, message}[]}` with plain messages for `stale_hash` ("It changed since you saw it."), `already_decided`, `not_awaiting_approval`, `not_bulk`, `forbidden`. One audit entry per approval (existing) plus `approval.bulk_run` with counts.
- `GET/PUT /brands/:brandId/post-colours` (permission `edit_profile`): `{colours: {background,text,accent} | null}`; PUT with `null` resets; `coloursProblem` message on 400; audited `brand.post_colours_set`.

- [ ] **Step 1: Write failing tests**: three waiting posts, bulk approves all three, each with its own approval row and hash; one whose hash is stale is skipped while two go through; a brief in the list is skipped `not_bulk` and stays waiting; with `bulkKinds` set to `[]` every post is skipped; PATCH with `strategy_brief` is 400; an approver may call it, a viewer gets 403; colours PUT refuses white on `#eeeeee` with a plain message, GET returns what was set, reset returns null; both audited.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core` and typecheck: pass.
- [ ] **Step 5: Commit** `feat: approve all that passed, and the settings behind it`.

### Task 5: Today read, slot stop/move/restart, and the plan note (core)

**Files:** Create `apps/core/src/content/today.ts`, `slots.ts`, `routes/content-today.ts`, `routes/content-slots.ts`; modify `content/plan-due.ts`, `routes/content-plan.ts`, `content/plan.ts` (plan-time note for same-day duplicates); tests `today.test.ts`, `slots.test.ts`, extend `plan-due` tests and `lock-order.test.ts`.

**Interfaces:**
- `GET /brands/:brandId/content/today` (permission `approve_content`): `{cards: Card[], more: number, bulk: {allowed: boolean, count: number}, beingWritten: number, plannedThisWeek: boolean, autoPlan: boolean, autoPlanNote: string|null}`; `Card = {itemId, versionId, hash, hashScheme, kind, title, summary (caption clipped to 140), channel|null, day|null, thumbnail: string|null (the version's visual_svg), check: {passed: boolean, reason: string|null}, waitingSince, overdue, oneTap: boolean}`. Cards are: current versions in `awaiting_approval` (passed), `check_failed` posts (reason = the failed check's reason; "Needs your decision"), and slots in `needs_decision` with no item (itemId null, reason = slot reason). Passed first, oldest first; at most 30, `more` counts the rest. `oneTap` is true only for a `social_post` the setting allows; other kinds get Look closer only (R42). `bulk.count` is the number of passed cards with `oneTap`.
- `POST /brands/:brandId/content/slots/:slotId/stop` (`approve_content`): from `planned`, `in_production` (sets `job_control.cancel_requested` for its job; a late result is ignored by `slotOfJob`), `awaiting_approval` (the waiting or approved version moves to `superseded`, cause `slot_stopped`, request closed), `needs_decision`; refuses a `scheduled` or later version with 409 `already_sent`. Slot becomes `stopped`, reason "You stopped this slot.". Audit `content.slot_stopped`.
- `POST .../slots/:slotId/move` body `{day: YYYY-MM-DD}`: the day must lie in the slot's plan week (Monday to Sunday) and not before today in IST (else 400 `day_outside_week`, `day_in_past`), and not clash with another slot of the same channel and topic (409 `slot_clash`). Slot states `stopped` cannot move. Audit `content.slot_moved` with from and to. Moving back is its own undo.
- `POST .../slots/:slotId/restart` (owner, `onboard_brand`): a `stopped` slot with no live job starts the copywriter again (reuses `startCopywriterWithin`), state `in_production`.
- Weekly tick: `planDue` writes `app.brand.auto_plan_note` with the plain reason when a brand is refused (`no_brief`, `brand_stopped`, `agent_unavailable`, `facts_needed`) and clears it when it plans or finds the week planned; `GET content/plan` returns `autoPlanNote`. Closes "refusals of the weekly tick are logged but not shown".
- Same-day duplicates: `planWeekFor` reports `{notes: string[]}` listing any two slots of one channel sharing a day and topic that the unique index dropped ("Two posts about X on Tuesday were made one."); the plan reply and `GET content/plan` carry it as `planNote`. Closes the M13 caveat without changing the planner. (Stored in `content_plan` is avoided: derived on read by comparing the brief's `planWeek` count with the slots, so no schema change.)

- [ ] **Step 1: Write failing tests**: Today lists a passed post with its thumbnail and `check.passed`, a check-failed edited post with its reason, a `needs_decision` slot, none from another brand (RLS), a brief with `oneTap` false, an empty brand with the counts; stop on a waiting post supersedes it and closes its request, stop on an approved post supersedes it, stop on a `scheduled` one gives `already_sent`; a result arriving for a stopped slot's job changes nothing; move to Wednesday works, to next week 400, to yesterday 400, clash 409; restart is owner-only; the tick with no brief writes the note and the next good tick clears it; `GET plan` shows it; a week where two slots collide reports the note.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core apps/worker` and typecheck: pass.
- [ ] **Step 5: Commit** `feat: Today, stop and move a slot, and why the weekly plan did not run`.

### Task 6: The Today block on Home

**Files:** Create `apps/dashboard/src/screens/Today.tsx`, `today-words.ts`; modify `BrandHome.tsx`, `HomeBlocks.tsx` (the old "Waiting for you" section is removed; Today replaces it and sits first), `api/schemas.ts`, `item-actions.ts` (`approveShown` is reused, `undoApproval`, `approveBulk`), `styles/globals.css`; tests `today.test.tsx`, update `home.test.tsx`.

**Interfaces:**
- `TodayBlock({brandId, canApprove})` loads `GET content/today`; shown only when the home reply's `waiting` is not null (roles with approve rights). Each card: thumbnail (`<img>` data URL only, via `svgDataUrl`), title, one-line summary, a tag "Passed all checks" (ok) or "Needs your decision: <reason>" (danger), waiting time, and two buttons: **Approve** (only when `oneTap`) and **Look closer** (link to the item). One next action: a needs-decision card has Look closer only.
- A header line "N posts are waiting for you" and one button **Approve all that passed (N)** shown when `bulk.count >= 2`, behind a one-step confirm that lists the posts. After a card or bulk approve, the card turns into "Approved. **Undo**" for the rest of the visit; Undo calls the undo route. Skipped items from bulk are listed in plain words.
- Empty state, three cases: planned and writing ("Nothing is waiting for you yet. 2 posts are being written; they appear here when the checks pass."), no plan ("Nothing is planned for the coming week. Press Plan the week, or switch on planning by itself." with the button for the owner), idle ("Nothing is waiting for you. New posts appear here after the weekly plan is written and checked."). `autoPlanNote` shows as a callout.
- Phone: cards stack, buttons full width, at least 44 px tall.

- [ ] **Step 1: Write failing tests**: a card renders title, summary, "Passed all checks", Approve and Look closer; a needs-decision card shows its reason and no Approve; a brief card has no Approve; the bulk button appears at 2 or more and is absent at 1; the three empty states; the picture is an `<img>` and a payload with `<script>` renders no script element; Home headings are `Today`, `Results`, `Progress`, `Problems` (updated `home.test.tsx`); interaction: Approve calls the approve route with the card's own hash, then shows Undo; bulk shows the skipped list.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** with existing styles.
- [ ] **Step 4: Run** `npx vitest run apps/dashboard`, typecheck, lint: pass.
- [ ] **Step 5: Commit** `feat: Today replaces the waiting block on Home`.

### Task 7: The post review: phone frame, tabs, sources, AI labels, four actions

**Files:** Create `PostEditForm.tsx`; modify `PostReview.tsx`, `PostPreview.tsx`, `ItemReview.tsx`, `ItemScreen.tsx`, `item-actions.ts` (`editPostText`, `undoApproval`), `api/schemas.ts` (`postProvenance` additions); tests extend `post-review.test.tsx`, `item.test.tsx`, `screens-interaction.test.tsx`.

**Interfaces:**
- Alternatives become tabs: "Chosen", "Version 2", "Version 3" (`role="tablist"`); each tab shows its own phone frame (the alternative's `visual_svg` and text), its scores and note. Tabs are view only (R43).
- Labels: "Written by an AI writer" on the caption, "Picture made by code in the brand's colours: no AI image" (or "in the standard colours" when `visual.colours` is `default`), "Edited by you" on an edited version. Facts show their statement and "Source: ...".
- Four actions for a post, always in the action bar: **Approve**, **Ask for changes**, **Edit**, **Reject** (the Comment button stays secondary). Edit opens `PostEditForm` (caption, hashtags one per line, call to action) with the picture shown read-only and "Your changes are checked again before you can approve." After saving: the notice says "Saved as version N. All checks passed." or "Saved as version N, but it needs your decision: <reasons>."; the screen reloads the item. A `check_failed` version shows its reasons at the top and Edit is the one next action.
- When the shown version is `approved`: an **Undo approval** button and "Approved. You can take this back until it is sent." Failure shows the core's plain message.
- The action bar becomes a bottom bar on phones with the Approve button first.

- [ ] **Step 1: Write failing tests**: tablist with three tabs for a post with two alternatives, the second tab's caption shows on selection; labels present; fact source text present; Edit button now present for a post and absent for a brief; the edit form posts only the three fields to `post-edit` and shows the failed-check notice; Undo shows only for `approved`; a viewer sees no actions.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/dashboard`, typecheck, lint: pass.
- [ ] **Step 5: Commit** `feat: the post review with tabs, sources, edit and undo`.

### Task 8: The calendar and the two settings screens

**Files:** Create `screens/Calendar.tsx`, route `app/(app)/b/[brand]/calendar/page.tsx`; modify `frame/SideMenu.tsx` (entry "Calendar" for owner, brand_admin, approver, viewer, after Content), `content-words.ts`, `Content.tsx` (shows `autoPlanNote` and `planNote`), `ApprovalSettings.tsx` (bulk kinds), `BrandSettings.tsx` (colours form), `api/schemas.ts`; tests `calendar.test.tsx`, extend `approval-settings.test.tsx`, `settings.test.tsx`, `frame.test.tsx`.

**Interfaces:**
- Calendar: week navigation (Previous, This week, Next) over the plans from `GET content/plan`; seven days. Desktop: seven columns; phone: one section per day. Each slot shows channel, topic, state tag (Planned, Being written, Waiting for you, Approved, Needs your decision, Stopped), and buttons: **Open** (when it has an item), **Move** (a `<select>` of the week's other days, which works by touch, then Move button; no drag, R44), **Stop this slot** (confirm; for a stopped slot, owner sees **Write it again**). A legend line says "Published posts will show here once publishing is switched on." Empty week: "Nothing is planned for this week. Plan the week from Content."
- Approval settings: "Approve several at once" with a checkbox per allowed kind ("Social posts", "Article drafts"), and a fixed sentence "Strategy briefs, budgets, contracts and verified facts are always approved one by one." Settings: "Colours for post pictures": three colour inputs, a live contrast warning from the core's message, Save and "Use the standard colours".
- Roles: viewer sees no Move, Stop or Approve.

- [ ] **Step 1: Write failing tests**: menu has Calendar for the four roles and not for the sales contact; a week renders slots under the right day with state words; Move calls the move route and the slot appears under the new day; the clash message is shown in plain words; Stop asks first and then shows Stopped; viewer has no buttons; bulk-kind toggle sends `bulkKinds`; colours form shows the core's refusal for low contrast.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/dashboard`, typecheck, lint: pass.
- [ ] **Step 5: Commit** `feat: the week calendar, bulk and colour settings`.

### Task 9: The browser test, desktop and phone

**Files:** Create `apps/dashboard/e2e/approval.spec.ts`, `approval-phone.spec.ts`; modify `control.ts`/`stack.ts` only if a helper is needed (for example `setPostColours`); update `content.spec.ts` and `content-phone.spec.ts` where Home or the item screen changed.

- [ ] **Step 1: Write the specs** (stand-in model, three slots as in `content.spec.ts`): the owner plans the week on Content; Home shows the Today block with three cards each "Passed all checks"; **Approve** one card, it turns into "Approved. Undo"; press Undo and the card is back waiting with a new version; approve it again; open another card with Look closer, Edit its caption to add "DM us" and see "needs your decision" with the reason, Edit again to a clean caption and see "All checks passed", and approve it from the item screen; the third card is approved with **Approve all that passed** (the count reads 1, so also a case with two: ask for changes on none, bulk approves the remaining two in a second brand run if needed); the Calendar shows Approved for the approved posts and Waiting for none; Move one slot to another day with the day picker and see it under that day; Stop a slot and see Stopped. A viewer user sees the calendar with no buttons. Set post colours in Settings before planning and assert the picture's `src` decodes to an SVG containing the chosen background. Phone project: same journey by touch, `expectNoHorizontalScroll` on Home, the item and the Calendar, Approve in viewport, screenshots to `test-results/`.
- [ ] **Step 2: Run, see them fail**, then fix the support code until green: `/opt/mkt-dev/server-run-browser.sh "npm ci && npm run e2e"` (all earlier specs still pass).
- [ ] **Step 3: Commit** `test: today, edit, undo, bulk and calendar in the browser`.

### Task 10: Docs, and the owner's click-through

**Files:** Modify `docs/progress.md` (section "Phase 3, milestone 14: The approval experience": table of items, evidence, rulings R38 to R44, known and deferred), `docs/operations.md` ("Production steps at the end of milestone 14"), `docs/app-flow/2026-10-04-app-flow.md` only if the Today block changes 4.1 wording (one line), the roadmap artifact.

- [ ] **Step 1: Write the docs.** Operations: **a migration is needed** (0034, three columns, brief locks on `app.brand` and `app.approval_setting`; deploy when no job or run is open), then rebuild and recreate core and dashboard (worker unchanged: no agent or handler changed), smoke, no agent release. Existing waiting posts made by M13 have no `visual` or `sources` in their provenance: the screens must show them without those parts (covered by a test in Task 7). Prettier clean.
- [ ] **Step 2: Pull request**, CI green (verify and e2e), merge (the owner has authorised push and merge once verified).
- [ ] **Step 3: Deploy to production** by the M12/M13 manual method (backup, `git archive`, `rsync -rc`, migrate, rebuild, smoke, firewall check).
- [ ] **Step 4: Click-through with the owner** on Aztek's real week: Today, approve one, undo it, edit a caption, bulk approve, move and stop a slot, set the brand colours.

---

## Rulings

- **R38 Undo is a new version, not a state move.** Undo makes a new version with the same text, which supersedes the approved one and goes through the checks again. Reason: the state table has no `approved -> awaiting_approval` and the approval request is one per version; this needs no migration of the state machine. Cost if wrong: version numbers grow by one per undo and the history shows an extra version.
- **R39 An edit of a post is done by a new route that takes only caption, hashtags and call to action; the picture, headline and facts cannot be edited.** The code checks run again inside the request; scores from the director are not carried over (an edited version shows code checks only). Cost if wrong: a wrong headline needs "Ask for changes".
- **R40 Brand colours are set by the owner in Settings (three colours, contrast checked), not read from the profile.** Reason: the profile holds no colours and research does not find them. Cost if wrong: the owner types three values once; if later research finds colours they can fill the same field.
- **R41 The photo template exists in the renderer and is tested, but is not wired.** There is no asset store and no upload. Minimum reference needed later: an `app.asset` row (sha256, mime, storage key, `ai_generated` false) and an asset id in the payload's `assets` with role `photo`; upload UI is out of scope. Cost if wrong: none today.
- **R42 One-tap Approve on a card only for `social_post`.** A brief or other kind has Look closer only. Cost if wrong: one extra click.
- **R43 Alternatives are tabs to read, not a button to swap.** Reason: an alternative may cite different facts and carries no stored picture of its own beyond the preview. Cost if wrong: the owner asks for changes quoting it.
- **R44 The calendar moves a slot with a day picker, no drag.** Reason: drag is unreliable by touch and the picker meets the "works on a phone" rule. Cost if wrong: desktop users click twice instead of dragging.
- **R45 Stop and move are allowed to anyone who may approve; restart is owner only.** Reason: the calendar is where approvers work; restart spends model money. Cost if wrong: an approver can stop a slot the owner wanted (the owner restarts it).
- **R46 A move stays inside the slot's own week and not in the past.** Cost if wrong: moving a post to next week means planning that week.
- **R47 Stopping a slot with a version that is scheduled or later is refused (`already_sent`).** The scheduled case is M15's: it must decide whether an unsent scheduled post can be taken back, and extend `undoApproval` to cancel its outbox action in the same transaction.
- **R48 Bulk approval runs one transaction per post.** A failure of one never rolls back the rest, and each approval is the normal approval with its own audit entry.
- **R49 Thumbnails travel inline in the Today reply (at most 30 cards).** About 3 KB each. Cost if wrong: a slower Home with many posts; switch to a picture route.
- **R50 Same-day duplicates are reported, not prevented.** The planner is unchanged; a note says that two slots became one.

## Self-review

- **Coverage:** Today (T5, T6), bulk (T4, T6), review improvements (T3, T7), edit-then-recheck (T3, T7), calendar with stop and move (T5, T8), colours and photo template (T2, T3, T8), deferred items: colours (T3), tick refusals and duplicates (T5), browser proof (T9), docs and migration answer (T10). Publishing, compliance profiles, search and AI image/video are out of scope.
- **Names used in every task:** `postEditSchema`, `coloursProblem`, `variantOfPayload`, `editPost`, `undoApproval`, `approve-bulk`, `bulkKinds`, `post_colours`, `auto_plan_note`, `oneTap`.
- **Not verified:** helper names in the test support files; the fact-source join; whether the settled hook needs a change for stopped slots (it should not, because `slotOfJob` only returns `in_production` slots).
