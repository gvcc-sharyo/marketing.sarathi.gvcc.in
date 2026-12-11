# Milestone 15: Publishing (shadow mode end to end) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An approved social post becomes a scheduled post and, at its time, is handed to a connection service that holds the brand's tokens and sends it once through a channel adapter (here a recorded stand-in; real platform calls stay switched off). The platform's post id is recorded and the calendar says "Published". A send whose outcome is unclear becomes "publish unknown" and is settled by looking for the post, or by the owner. A brand in shadow mode holds everything and sends nothing, but records exactly what it would have sent. Nothing publishes without an approved compliance profile for the market, channel and content type, a recorded right to every photo, links on approved domains and the checks of content guidelines 14.1 (the accuracy, safety, disclosure and rights rows deferred by R36). Undo works until the moment of sending.

**Architecture:** The core keeps the outbox and the action state machine and does every check. A new service, `apps/connector` (own process, own database role, own network), holds the only copy of platform tokens (envelope-encrypted) and is the only thing that speaks to a platform; it takes narrow commands by id and returns an outcome. Approval of a `social_post` runs a hook that, in the approval's transaction, builds the exact send (text assembled by code, links tagged by code, picture rendered to a platform image), freezes it in the outbox row, and moves the version `approved -> scheduled`. A dispatcher in the core (poked every 30 seconds by the worker, which holds no token) claims due actions, re-derives the gate from current facts, rules, profile, connection, kill switch and shadow flag, marks the action `submitted`, calls the connector, and records the outcome. Holds are derived from the gate every tick, not stored decisions, so they clear by themselves when their cause clears. The work queue (pg-boss) is not used: the outbox is the queue (R143).

**Tech Stack:** TypeScript, zod in `@mkt/shared`, Vitest with the real Postgres stack, Express (core and connector), Node `crypto` (AES-256-GCM envelope), `@resvg/resvg-js` for the picture raster (free, no browser; spiked first, Task 5), React dashboard (`renderToStaticMarkup` tests), Playwright browser suite.

**Spec:** `docs/specs/2026-12-04-phase-3-content-publishing.md` 5.2 (payload), 5.5 (compliance profiles), 5.7 (Publishing), 6 (M15 row: "Failure tests (timeout, duplicate, revoked token); browser test that an approved post reaches the stand-in once"). Architecture 8.2, 9, 10, 11, 13.4, 13.5. Content guidelines 10, 14.1, 15, 16.1. App flow 5.5, 5.7, 5.8, 5.11. PRD 13.3 (link tags), P0-20, P0-25. Progress: R36 (checks deferred to M15), R47 (scheduled posts), R95 and the pause-dates ruling (publishing meaning), M14 "Known and deferred" (published state in the calendar; approving per day of publishing; what moving the day of an approved post does).

## Rulings the owner must make (my recommendation first; each is cheap to reverse unless said)

| # | Question | My recommendation | Cost if wrong |
|---|---|---|---|
| O1 | What does an approval cover, and what does moving the day of an approved post do? | The approval covers the exact words, picture and channel (the hash), plus the day it was approved for, which is recorded. Moving an approved or scheduled post to another day of its own week (not past, not a paused day) keeps the approval and changes the send time; it is audited (`publishing.day_changed`). Moving to a later week is not allowed (R46). | A post goes out a day earlier or later than the approver pictured; every move is in the audit log and Undo still works until it is sent. |
| O2 | When does a post go out? | Slot day at a brand posting time, default 10:00 India time (a setting). Approved after that time on its day: sent 15 minutes after approval (the undo window), never later than the end of that day; otherwise the next day's posting time, said on the card. A post still unsent 6 hours after its time (setting) is held "late" and the owner chooses Send now or Take back; it is never sent late by itself. | Wrong times of day; one setting each. |
| O3 | What does shadow mode hold, and how does a channel go live? | Shadow: everything is made, approved and scheduled as usual; at the send time the dispatcher runs the whole gate, builds the exact request and stores it as "would have sent", and sends nothing, not even to the stand-in. Turning shadow off cancels what shadow held and takes those posts back to waiting (nothing approved during shadow ever leaks). A real connection also has its own "live" switch (owner, second factor, off by default); the first post of a channel after going live waits for one extra tap. | One extra tap at go-live; re-approving posts after shadow. |
| O4 | Compliance profile for Aztek | Build the mechanism and one bare draft per channel (Instagram, Facebook, LinkedIn; India; organic post) that holds only the mechanical rules of guidelines 10 (hashtag limit 5, the brand's own forbidden words) and an empty disclosure list, for the owner to read, fill in and approve on screen with a second factor (P3-4: owner is interim legal approver; a lawyer replaces this before outside customers, F1). No Legal agent run in M15 (no model spend). Review date one year ahead. | If the owner leaves a legal rule out, a post goes out without it; the profile text is versioned and every published post records the version. |
| O5 | Rights and consent for photos | One tap per photo on the Photos screen: "This is our own photo; anyone identifiable in it agreed" (plus a note when people are shown). A post using a photo or finished picture with no recorded right fails the rights check and cannot be approved. Existing photos start unconfirmed, so the owner confirms the few that exist (Aztek, 11oils) once. | One extra tap per photo. |
| O6 | Accuracy and safety of a post the owner edited | No model is re-run on an edit (no spend, no new agent). The two checks record "words edited by a person, not re-read by the reviewer" and the Approve screen says so in one line; the person approving is the check. A change of picture only keeps the earlier result. | An edit that overstates a fact is caught only by the approver's eyes. |
| O7 | Links | Every link is tagged by code (PRD 13.3) and only on approved domains (default: the brand's website domain; the owner may add more). A link on another domain or a shortener fails the post. The writer produces no link today; I recommend an optional per-brand "post link" (an approved-domain address) that code appends after the call to action on Facebook and LinkedIn, never on Instagram (links in captions are not clickable there). Unset by default, so nothing changes until the owner sets it. | A post goes out with no link until the owner chooses one. |
| O8 | When the outcome of a send is unknown | The platform is asked up to 5 times at 1, 5, 15, 30 and 60 minutes; "not posted" needs two clear answers 5 minutes apart. Still unsure: it appears under Publishing, "Needs you", with what was sent, and the owner marks it posted or not posted (and the owner is alerted). A post is never sent again while unknown. | An unusual delay shows in the owner's list; at worst one manual tap. |
| O9 | Where the tokens live | A separate connection service with its own database role and network (architecture 5, 13.4), master key in a root-only secret file on the host (no paid key service, per the free-services rule), one data key per brand. A copy of the database alone cannot read a token. Cost: one more container, one role password and one secret file at deploy. | The simpler alternative (a module inside the core) puts tokens where the core and its logs can reach them. |
| O10 | What "real backend" means in M15 | The adapter interface, the stand-in and, for Instagram, Facebook and LinkedIn, the real request builders and reply classifiers written from the platforms' documentation and tested on documentation-shaped fixtures; their send is disabled (it refuses unless `PLATFORM_LIVE_<PLATFORM>=1` and the connection is live). They are labelled "not yet run against the platform" until each platform approves the app (D1 to D4) and a sandbox run is done in a follow-up. YouTube waits for video (no adapter). | The first real run may need small fixes to the real adapters. |
| O11 | Approving "per day" and "per week" (decided flexible on 2026-10-04, default one week) | Calendar buttons "Approve this day (N)" and "Approve this week (N)" that approve every passed post of the period through the existing bulk route (each against its own hash). No new setting. I read "approving per day of publishing" in M14's deferred list as this calendar approval; if you meant an approval bound to the publishing day, O1 is the answer to that. | A button the owner does not use. |
| O12 | Pictures for platforms | The post picture is an SVG; platforms need PNG or JPEG. A free rasterizer (`@resvg/resvg-js`) makes a PNG. Instagram also needs the image at a public https address when the post is created, so the core serves each prepared image at an unguessable, expiring address (15 minutes) that the proxy must let through. That address is used only by the real Instagram backend, so nothing is exposed until go-live. | If the rasterizer cannot draw our text or WebP photos, the spike in Task 5 says so before anything else is built and I come back to you (the alternative is a headless browser step on the server). |

## Facts I could not find (the implementer reads these first)

- No rasterizer is installed and the picture template names no font file (`post-visual.ts` writes `font-family`). Whether `@resvg/resvg-js` draws that text and WebP photos on the Node image is unproven: Task 5 begins with a spike and stops if it fails.
- A post's channel is read back from its title ("<channel> post: <headline>", `channelOfPayload`), and a channel is a free lower-case word from the brief ("instagram"). `platformOfChannel` must therefore map names and say plainly when a channel has no adapter.
- Brand "market" does not exist (guidelines 15.1 needs it). Task 3 adds `brand.market` default `IN`.
- `app.outbox_action` has no update restriction and `mkt_app` may delete rows (0004). Task 2 removes delete.
- The real platforms' exact request and reply shapes are written from my knowledge of their public documentation, not checked against it or against any call (none are allowed). Every real-adapter fixture is labelled as such.
- The helper names in `apps/core/test/post-support.ts`, `content-support.ts`, `support.ts` and the e2e `stack.ts`/`control.ts` are as listed in their `export` lines; read them in full before writing tests. `apps/dashboard/e2e/stack.ts` ports: 3410 to 3412 are used; this plan uses 3413 (connector) and 3414 (stand-in platform).
- The rolling production steps (a new container, a new role password, the proxy path for prepared images) are written in Task 25 and not done here.

## Global Constraints

- Nothing runs on the laptop. Tests run on the development server only, through the owner's wrapper (it syncs the repo without `node_modules` and runs `/opt/mkt-dev/run.sh "<command>"`; browser suite `/opt/mkt-dev/server-run-browser.sh`). The production host has a copy of that layout too: never use it, never touch any production container or file, never read production data. Server addresses never enter the repo, a commit or a pull request.
- No real platform call, no real token, no model call, no evaluation run, no agent file change in this milestone. Stand-ins only. The stand-in connection exists only when configuration allows it (R151); production configuration refuses it.
- A token never appears in: n8n, the worker, the core's memory or database role, a log line, an audit entry, a reply, an error message, a test snapshot. Tests grep for it.
- A model never writes anything that is sent. The text sent is assembled by code from the approved version (R147); the connector accepts commands by id and cannot be told where to send.
- Content versions are immutable; the approval names a hash; the dispatcher re-checks the hash (approval row, version row and the frozen command all agree) before it sends, and sends once: the action's idempotency key goes to the platform where it supports one, and the stand-in's ledger counts any repeat.
- Lock order (replaces R85's tail for publishing, R146): brand row (shared); job rows; slot job control and slot; item; version state; outbox action; approval request; audit chain. Take back, stop slot, move day, dispatch and reconcile all follow it. `apps/core/test/lock-order.test.ts` gains each new path.
- Every user-facing sentence is plain words: no id, code name or raw platform error on a screen (the platform's own message is kept in the attempt record, shown only on the owner's "Needs you" detail). Every screen fits a phone; touch targets 44 px. Times in notes and on screen are India time.
- Migrations take brief locks on `app.brand` and `app.outbox_action`: deploy when no job or request is open.
- Commit messages end with the attribution lines the session gives. `npx prettier --write` on changed files and `npm run verify` before a task is done.

## Review Focus

- Exactly-once: two dispatchers, a crash after `submitted`, a timeout after the platform accepted, a retry after a refusal before sending: the stand-in ledger never holds two posts for one action, and an unknown action is never blindly sent again.
- The dispatcher decides from current truth, not from the schedule row: an approval that was cancelled, a version that is no longer scheduled, a fact retired, a rule added, a profile expired, a connection revoked, a channel kill switch, a paused day: none of them sends.
- Shadow mode and "no connection" send nothing and call no connector; a stand-in connection is impossible in production configuration.
- Tokens: a database dump read as `mkt_app`, `mkt_queue`, `mkt_readonly` or `mkt_owner_view` holds none; `mkt_connection` cannot read content, approvals or facts; no reply, log or audit entry carries one.
- A take back, a stop and a move of a scheduled post cancel or change its action in the same transaction; an action already `submitted` cannot be taken back (it is reconciled).
- Each new blocking check fails closed (no profile, expired profile, unreadable rule, no recorded right, a link off the approved domains) and the reason is in plain words.
- The calendar, Today and the post review never show an id, an internal state or a raw platform message; a viewer sees status and no button.

## File Structure

- Create `packages/db/migrations/0037_connections.sql`, `0038_publishing_outbox.sql`, `0039_compliance_rights.sql`.
- Create `packages/shared/src/publishing.ts` (links, text, time, command, outcomes, platform table), `packages/shared/src/compliance.ts` (profile rules schema and check); modify `index.ts`, `social-post.ts` (check names), `pause-dates.ts` (single-day helper).
- Create workspace `apps/connector` (`package.json`, `tsconfig`, `src/main.ts`, `config.ts`, `server.ts`, `service-auth.ts`, `crypto.ts`, `token-store.ts`, `connections.ts`, `commands.ts`, `adapters/types.ts`, `adapters/standin-backend.ts`, `adapters/standin-platform.ts` (test and dev only), `adapters/real/meta.ts`, `real/linkedin.ts`, `test/`); `infra/prod/Dockerfile` target `connector`, `compose.yaml` service, `secrets.example/connector.env.example`.
- Create core `apps/core/src/publishing/` (`schedule.ts`, `command.ts`, `media.ts`, `gate.ts`, `dispatch.ts`, `reconcile.ts`, `resolve.ts`, `shadow.ts`, `holds.ts`, `reads.ts`, `connections.ts`, `compliance.ts`, `rights.ts`, `settings.ts`, `connector-port.ts`, `connector-http.ts`) and routes `routes/publishing.ts`, `connections.ts`, `compliance.ts`, `publishing-settings.ts`, `media.ts`; modify `approvals/service.ts` (approval hooks), `content/post-checks.ts`, `post-edit.ts` (take back of scheduled), `plan-results.ts`, `slots.ts`, `today.ts`, `bulk.ts`, `slot-view.ts`, `states.ts`, `invalidate.ts`, `killswitch/service.ts`, `routes/worker.ts`, `routes/killswitch.ts`, `routes/photos.ts`, `server.ts`, `config.ts`, `access/routes.ts` users.
- Modify worker `apps/worker/src/core-client.ts`, `maintenance.ts`, `main.ts`; create `apps/worker/src/publishing.ts`.
- Dashboard: create `screens/Publishing.tsx`, `Connections.tsx`, `ComplianceProfiles.tsx`, `PublishingSettings.tsx`, `publishing-words.ts`, routes `app/(app)/b/[brand]/publishing/page.tsx`, `settings/connections/page.tsx`, `settings/compliance/page.tsx`, `settings/publishing/page.tsx`; modify `Calendar.tsx`, `Today.tsx`, `PostReview.tsx`, `PostPreview.tsx`, `Photos.tsx`, `Safety.tsx` (shadow wording and confirm), `frame/SideMenu.tsx`, `frame/StatusBanner.tsx`, `api/schemas.ts`, `content-words.ts`, `audit-words.ts`, `item-actions.ts`, `styles/globals.css`.
- E2E: `apps/dashboard/e2e/publishing.spec.ts`, `publishing-phone.spec.ts`, `stack.ts`, `control.ts`.

---

### Task 1: Migration 0037, connections and the secrets schema

**Files:** Create `packages/db/migrations/0037_connections.sql`; tests `packages/db/test/connections-schema.test.ts`; modify `apps/ops/src/set-role-passwords.ts` (add `mkt_connection` to `ROLES`), `apps/ops/src/prepare.ts`, `infra/prod/secrets.example/roles.env.example` (`MKT_CONNECTION_PASSWORD`), `packages/db/src/isolation-probes.ts` and the role-count tests that list roles.

**Interfaces:**
- Role `mkt_connection` (nologin, created like 0001). Schema `secrets` with `revoke all ... from public`.
- `app.connection (id, brand_id, platform, mode 'real'|'standin', account_id, account_name, scopes text[], status 'connected'|'needs_reconnect'|'revoked', status_reason, live boolean default false, expires_at, refresh_after, connected_by, connected_at, updated_at)`; unique `(brand_id, id)`; unique `(brand_id, platform)` where `status <> 'revoked'`; forced row security (the 0004 policy shape).
- `secrets.data_key (brand_id pk, wrapped_key bytea, key_version int)`, `secrets.connection_token (connection_id pk, brand_id, ciphertext bytea, nonce bytea, key_version int, updated_at)`, `secrets.connect_attempt (state_hash bytea pk, brand_id, user_id, platform, verifier_ct bytea, expires_at, used_at)`; forced row security by brand; no grant to any role but `mkt_connection`.
- Grants: `mkt_app` select, insert and update (`status, status_reason, live, expires_at, refresh_after, updated_at`) on `app.connection`, nothing on `secrets`; `mkt_connection`: all on `secrets.*`, select and update of the same columns on `app.connection`, select on `app.outbox_action` (added in Task 2) and nothing else in `app`.
- Down: drops the three secrets tables, `app.connection`, schema `secrets` (role stays, like the others).

- [ ] **Step 1: Write failing tests:** the brand-isolation policy hides another brand's connection from `mkt_app`; `mkt_app`, `mkt_queue`, `mkt_readonly`, `mkt_owner_view` get "permission denied" on `secrets.connection_token`, `data_key`, `connect_attempt`; `mkt_connection` reads and writes them under its brand and not another's; `mkt_connection` is refused `select` on `app.content_version`, `app.approval`, `app.verified_fact`; two `connected` connections for one brand and platform are refused, a revoked one beside a new one is allowed; a bad status or platform is refused; the ops role list includes the role and `checkRolePasswords` names it when empty; the rollback-count tests move by one migration; the isolation catalog still passes.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run packages/db/test/connections-schema.test.ts apps/ops`. Expected: FAIL, "relation app.connection does not exist" and the role list test fails.
- [ ] **Step 3: Write the migration** (Up and Down) and the ops and example changes.
- [ ] **Step 4: Run** `npx vitest run packages/db apps/ops`. Expected: PASS, no skipped isolation probe.
- [ ] **Step 5: Commit** `feat(db): connections, a secrets schema only the connection role can read`.

### Task 2: Migration 0038, the outbox grows into a publishing record

**Files:** Create `0038_publishing_outbox.sql`; tests `packages/db/test/publishing-schema.test.ts`; modify `apps/core/src/content/states.ts` (TRANSITIONS) and the test that compares it with `app.version_state_transition`.

**Interfaces:**
- `app.outbox_action` gains `platform text, connection_id uuid, command jsonb, scheduled_at timestamptz, attempts smallint not null default 0, next_attempt_at timestamptz, hold_reason text, cancelled_at timestamptz, cancel_reason text, submitted_at timestamptz, finished_at timestamptz, failure text, platform_post_id text, platform_post_url text`; the kind check becomes `('none','publish')`; partial unique index "one live publish action per version": `(brand_id, content_version_id) where kind='publish' and cancelled_at is null and state in ('pending','submitted','unknown')`; index on `(scheduled_at) where kind='publish' and state='pending' and cancelled_at is null`; `mkt_app` loses `delete` on it; a trigger refuses to change `command`, `idempotency_key`, `content_version_id` or `approval_id` once set (the frozen send never changes, R147).
- `app.action_attempt (id, brand_id, action_id, number, kind 'send'|'find'|'shadow', request_hash, started_at, finished_at, outcome text, detail jsonb)` insert and update-own-columns only; `app.manual_resolution (id, brand_id, action_id, decided_by, outcome 'posted'|'not_posted', note, at)` insert only; `app.publication (brand_id, version_id pk, action_id, platform, platform_post_id, url, stand_in boolean, published_at, profile_version_id uuid, facts jsonb)` insert only; `app.post_media (brand_id, sha256, mime, bytes bytea, width, height)` insert only, `mkt_connection` may select.
- `app.brand` gains `post_time time not null default '10:00'`, `late_limit_minutes int not null default 360 check (between 15 and 1440)`, `post_link text`.
- Transition `('scheduled','superseded')` added to `app.version_state_transition` (a scheduled post can be taken back) and to `TRANSITIONS`.
- Down: removes the columns, tables, the transition row and the trigger.

- [ ] **Step 1: Write failing tests:** a second live publish action for one version is refused, a cancelled one beside a new one is allowed; `command` cannot be updated after insert (trigger), `state` can; `mkt_app` cannot delete from `outbox_action`; `scheduled -> superseded` is allowed by the database and `published -> scheduled` is not; `TRANSITIONS` equals the table; the new tables are brand-isolated and insert-only; defaults on `app.brand`; a late limit of 5 is refused.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run packages/db/test/publishing-schema.test.ts apps/core/test/content-versions.test.ts`. Expected: FAIL, missing columns and the transition test fails.
- [ ] **Step 3: Write the migration and the `TRANSITIONS` row.**
- [ ] **Step 4: Run** `npx vitest run packages/db apps/core/test/content-versions.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): the outbox records a publication, and a scheduled post can be taken back`.

### Task 3: Migration 0039, compliance profiles, rights, approved domains, market

**Files:** Create `0039_compliance_rights.sql`; tests `packages/db/test/compliance-schema.test.ts`.

**Interfaces:**
- `app.brand.market text not null default 'IN'`.
- `app.compliance_profile_version (id, brand_id, market, channel, content_type, version int, rules jsonb, sources jsonb, review_date date, status 'draft'|'approved'|'expired'|'superseded', drafted_by_kind, drafted_by, approved_by, approved_at, created_at)`; unique `(brand_id, market, channel, content_type, version)`; one `approved` per `(brand_id, market, channel, content_type)` (partial unique); `mkt_app` select, insert, update `(rules, sources, review_date, status, approved_by, approved_at)`; a trigger refuses to change `rules` once `status` is `approved`, `superseded` or `expired` (a change is a new version, guidelines 15.2).
- `app.approved_domain (id, brand_id, domain, added_by, added_at)` unique `(brand_id, domain)`; `domain` check lower-case registrable form.
- `app.brand_photo` gains `rights_confirmed_at timestamptz, rights_confirmed_by uuid, people_shown boolean, consent_note text` with the column grant extended; the existing "retired photo never changes" trigger still holds; a check: `people_shown` with a confirmed right needs a `consent_note`.
- Down: drops the tables and columns.

- [ ] **Step 1: Write failing tests:** two approved profiles for one market, channel and type are refused, an approved beside a draft of the next version is allowed; editing `rules` of an approved row is refused, of a draft allowed; `people_shown` true with no note and a confirmed right is refused; a retired photo's rights cannot change; isolation by brand; domain `Example.COM` is refused.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run packages/db/test/compliance-schema.test.ts`. Expected: FAIL, tables missing.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** `npx vitest run packages/db`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): compliance profile versions, photo rights and approved domains`.

### Task 4: Shared publishing rules (pure)

**Files:** Create `packages/shared/src/publishing.ts`, `compliance.ts`; modify `index.ts`, `pause-dates.ts`; tests `packages/shared/test/publishing.test.ts`, `compliance.test.ts`.

**Interfaces:**
- `PLATFORMS`, `platformOfChannel(channel: string): Platform | null` (`instagram`, `facebook`, `linkedin`; `youtube` known but without adapter), `PLATFORM_RULES` (caption limit, hashtag cap, image aspect range, size limit, posts per day).
- `tagLinks(text, tags, isApproved)` returns `{text, links: {original, tagged, approved}[]}`: finds `https?://` and `www.` links, strips any existing `utm_*`, sets `utm_source` (platform), `utm_medium=organic-social`, `utm_campaign`, `utm_content` (the content item id), lower-case, words joined by hyphens; a link whose host is not approved is left unchanged and reported `approved:false`; idempotent. `campaignOf({brandSlug, weekStart, theme})` gives `aztek-organic-202612-<theme-slug>`.
- `assemblePostText({caption, callToAction, hashtags, link, disclosure})`: caption, blank line, call to action, link on its own line when given, blank line, hashtags joined by spaces, blank line, disclosure; omits empty parts; pure.
- `publishAt({day, postTime, approvedAt, leadMinutes = 15})` per O2 in India time (fixed +05:30; R157); `isLate(scheduledAt, now, limitMinutes)`.
- `preparedCommandSchema` (strict): `{v:1, platform, text, altText, media: {sha256, mime, byteLength, width, height} | null, versionId, versionHash, itemId, marker, links, profileVersionId, scheduledAt, approvedDay}`; `PublishOutcome` and `FindOutcome` unions: `accepted {postId, url}`, `refused {code, message}` (permanent), `not_sent {code, retryAfterSeconds?}` (certain nothing left), `auth_lost`, `unknown`.
- `complianceRulesSchema` `{disclosures: {text, when: 'always'}[], prohibitedPhrases: string[], maxHashtags: number | null, aiImageLabel: string | null}` and `checkCompliance(text, hashtags, rules)` with a plain reason (a disclosure must appear word for word in the assembled text).
- `pausedOn(ruleTexts, day): {paused: boolean; unreadable: string[]}` over the existing `pausedDays`.

- [ ] **Step 1: Write failing tests:** tagging a link twice equals once; a typed `utm_source=x` is replaced; a shortener host is `approved:false` and unchanged; capital letters and spaces in a theme become a lower-case hyphen slug; a link inside a hashtag is found; `assemblePostText` with no link and no disclosure has exactly caption, call to action, hashtags; `publishAt` for 09:00 approval on the day gives 10:00, for 10:20 gives 10:35, for 23:50 gives next day 10:00, a day already over gives the next 10:00 that is at least 15 minutes after approval; `isLate`; `platformOfChannel('Instagram ')` is `instagram` and `'tiktok'` is null; `checkCompliance` fails a disclosure worded differently and a sixth hashtag; the command schema refuses an extra key and a negative size; `pausedOn(['Publish nothing on Tuesdays'], '2026-12-15')` is paused.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run packages/shared/test/publishing.test.ts packages/shared/test/compliance.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run packages/shared` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(shared): link tags, the text that is sent, send times, outcomes and compliance rules`.

### Task 5: The picture for a platform (spike, then the raster and the stored media)

**Files:** Create `apps/core/src/publishing/media.ts`; modify `apps/core/package.json` (`@resvg/resvg-js`), `infra/prod/Dockerfile` if the optional-peer pruning removes it (`prune-optional-peers.mjs`); tests `apps/core/test/publishing-media.test.ts`.

**Interfaces:**
- `renderPostMedia(svg: string, aspect: 'square'|'portrait'): {mime: 'image/png', bytes: Buffer, width, height, sha256}`; `storePostMedia(client, brandId, media)` inserts into `app.post_media` once per sha256 and returns the sha256. Instagram needs 4:5 to 1.91:1 and under 8 MB (`PLATFORM_RULES`).
- A signed media address: `mediaAddress(sha256, expiresAt, secret)` and `GET /api/v1/media/:token` (no session; a token is HMAC of brand, sha256 and expiry, 15 minutes; served with `nosniff`); registered with its own declaration; used only by the real Instagram backend (O12).

- [ ] **Step 1: Spike first, no commit.** Render one text card, one photo card (JPEG, PNG and WebP photo) and one finished picture of the existing renderer to PNG on the development server and look at the files. Expected: the headline is legible, the photo is drawn, sizes under 8 MB. **If text is missing (no font) or WebP does not draw, stop and report; do not build Tasks 6 onward on a guess** (R153: the alternative is a headless-browser render step, an owner decision).
- [ ] **Step 2: Write failing tests:** the same SVG renders to the same bytes twice; a portrait picture is 1080x1350 and a square 1080x1080; the PNG has non-background pixels where the headline sits; a photo card shows the photo's mean colour in the photo area; media is stored once for two posts of one picture; `GET /api/v1/media/:token` returns the bytes with the right type for a valid token, 404 for an expired, tampered or other-brand token, and no cookie or header from the session is needed.
- [ ] **Step 3: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-media.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 4: Implement,** then run the same file and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): render a post's picture for a platform and keep it once`.

### Task 6: The connection service: skeleton, service token, envelope encryption

**Files:** Create workspace `apps/connector` (`package.json` with workspace deps `@mkt/db` and `@mkt/shared`, `tsconfig.json`, `src/config.ts`, `service-auth.ts`, `crypto.ts`, `token-store.ts`, `server.ts`, `main.ts`), tests `apps/connector/test/crypto.test.ts`, `service-auth.test.ts`, `token-store.test.ts`, `config.test.ts`; root `tsconfig.json` and `vitest.config.ts` include it.

**Interfaces:**
- `loadConnectorConfig(env)`: `DATABASE_URL` (role `mkt_connection`), `CONNECTOR_SECRET` (service token, must differ from the core's four secrets), `CONNECTOR_MASTER_KEY_FILE` (64 hex characters, file mode 0600 checked), `PUBLIC_ORIGIN`, `ALLOW_STANDIN` (accepted only when `NODE_ENV` is `test` or `development`), per-platform `PLATFORM_LIVE_*`. A failure names the variable, never a value.
- `crypto.ts`: `wrapDataKey(master, key)`, `unwrapDataKey`, `encryptToken(dataKey, plaintext, aad)`, `decryptToken` (AES-256-GCM, random 96-bit nonce, aad = `brandId:connectionId`), `rewrapAll(oldMaster, newMaster)`.
- `token-store.ts`: `saveTokens(client, brandId, connectionId, tokens)`, `readTokens`, `deleteTokens`; creates the brand's data key on first use; every call in `withBrand`.
- Service token: request carries `x-ts` and `x-sig` = HMAC-SHA256 of method, path, timestamp and body hash; window 60 seconds; constant-time compare; an unknown or stale request is 401 with no detail.

- [ ] **Step 1: Write failing tests:** encrypt then decrypt round-trips; a wrong brand or connection in the aad fails; a flipped byte fails; `rewrapAll` keeps every token readable under the new master and unreadable under the old; a database dump (select of the table as owner) contains no plaintext token bytes; the config refuses a missing key file, a key of 31 bytes, a file readable by group, a connector secret equal to the core's; `ALLOW_STANDIN=true` with `NODE_ENV=production` is refused; an unsigned, wrongly signed or 61-second-old request is 401 and a good one is 200 on `/health`; no log line contains a token (a logger test with a fake token).
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/connector`. Expected: FAIL, no tests found or modules missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/connector` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(connector): the connection service, its service token and encrypted token store`.

### Task 7: Channel adapters: the interface, the recorded stand-in, the real backends (disabled)

**Files:** Create `apps/connector/src/adapters/types.ts`, `standin-platform.ts`, `standin-backend.ts`, `real/meta.ts`, `real/linkedin.ts`, `registry.ts`; tests `apps/connector/test/adapters-standin.test.ts`, `adapters-real.test.ts`; fixtures `apps/connector/test/fixtures/*.json` (each file's first key `"source": "documentation shape, not recorded from the live platform"`).

**Interfaces:**
- `ChannelBackend { authorizeUrl(i), exchangeCode(i), refresh(i), revoke(i), publish(i: {tokens, command, idempotencyKey}): Promise<PublishOutcome>, find(i: {tokens, command, since}): Promise<FindOutcome> }` with `registry.backendFor(connection.mode, platform)`.
- The stand-in platform: a small HTTP server (`createStandInPlatform({port?})`) with `POST /oauth/authorize` (redirects straight back with a code), `POST /oauth/token`, `POST /oauth/revoke`, `POST /:platform/posts` (header `Idempotency-Key`; a repeat key returns the first post and counts a `duplicate`), `GET /:platform/posts?since=` , `GET /_ledger` (every request, in order, the "recorded" part), `POST /_script` (a queue of behaviours: `accept`, `refuse`, `rate_limit`, `timeout_before_accept`, `timeout_after_accept` (records the post, answers after the client gave up), `drop_after_accept`, `revoke_token`, `slow`), `POST /_reset`. In memory; started only by tests, the browser stack and local development.
- `StandInBackend` is an HTTP client of that server (real timeouts, real status codes) with the classifier of `real/meta.ts`: 2xx accepted; 400 and 403 refused; 429 and connection refused before send `not_sent`; 401 `auth_lost`; any failure after the request left (timeout, reset, 5xx) `unknown`.
- Real Meta and LinkedIn backends: request builders and reply classifiers as pure functions, and a `publish` that returns `refused {code: 'not_enabled'}` unless `PLATFORM_LIVE_<PLATFORM>=1` and `connection.live` (R156). Instagram builder uses the prepared media address (Task 5), Facebook and LinkedIn upload bytes.

- [ ] **Step 1: Write failing tests:** a post is recorded once with its text and picture hash; the same idempotency key twice gives one post and `duplicate: 1` in the ledger; each script behaviour yields the matching outcome class (`timeout_after_accept` gives `unknown` while the ledger holds the post; `timeout_before_accept` gives `unknown` while the ledger holds none); a token the stand-in revoked gives `auth_lost`; `find` returns the post by exact text inside the time window and nothing for another text; the real builders produce the documented URL, method and body shape for each platform from a fixture and put the idempotency key or marker where the platform allows; the real `publish` refuses with `not_enabled` by default and makes no network call (a fetch spy); a 429 maps to `not_sent` with `retryAfterSeconds`; a malformed reply is `unknown`, never `accepted`.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/connector/test/adapters-standin.test.ts apps/connector/test/adapters-real.test.ts`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/connector`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(connector): channel adapters, a recorded stand-in platform, real backends switched off`.

### Task 8: Connect, refresh, revoke (connector)

**Files:** Create `apps/connector/src/connections.ts`; tests `apps/connector/test/connections.test.ts`.

**Interfaces:**
- `startConnect({brandId, platform, userId, redirectUri})` stores a `secrets.connect_attempt` (state hash, PKCE verifier encrypted, 10 minutes) and returns `{authorizeUrl}`; `finishConnect({state, code, userId})` accepts a state once, only for the user and brand that started it, exchanges the code, saves tokens, writes `app.connection` (`connected`, expiry, account name) and returns `{connectionId, platform, accountName}`.
- `connectStandIn({brandId, platform, userId})` only when `ALLOW_STANDIN`; mode `standin`, live true.
- `refreshIfDue(connectionId)`: under a row lock on the token row, so two refreshes make one platform call; stores the new tokens; a refusal marks the connection `needs_reconnect` with a plain reason. `refreshDue(now)` for the tick (`refresh_after` passed).
- `revoke(connectionId)`: asks the platform to revoke, then deletes the tokens whatever the platform answered, status `revoked`; the reply says whether the platform confirmed.

- [ ] **Step 1: Write failing tests:** a state works once, twice is refused; another user's state is refused; an expired state (11 minutes) is refused; the verifier is not readable in the table; two refreshes at once make one platform token call; a single-use refresh token is replaced by the new one; a revoked refresh makes `needs_reconnect` and a later publish returns `auth_lost`; revoke deletes tokens even when the platform call fails and says so; `connectStandIn` is refused with `ALLOW_STANDIN` off; a second connect for one brand and platform replaces the first (the first becomes `revoked` after its tokens are deleted).
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/connector/test/connections.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/connector`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(connector): connect, refresh ahead of expiry, revoke`.

### Task 9: The publish and find commands (connector)

**Files:** Create `apps/connector/src/commands.ts`; extend `server.ts`; tests `apps/connector/test/commands.test.ts`.

**Interfaces:**
- `POST /v1/publish {brandId, actionId}` and `POST /v1/find {brandId, actionId}`: the connector loads the action's frozen `command`, `idempotency_key` and `connection_id` from `app.outbox_action` itself (select only), refuses unless the action is `submitted` with `kind = 'publish'` and the connection is the brand's `connected` one for the command's platform (`wrong_state`, `no_connection`), loads the media from `app.post_media` by the command's sha256, decrypts the tokens in memory only, calls the backend, and returns a `PublishOutcome`. An `auth_lost` also marks the connection `needs_reconnect`. No reply ever carries a token. A command cannot name a destination, text or url.
- `POST /v1/connections/...` for Task 8's functions with the same service token.

- [ ] **Step 1: Write failing tests:** a submitted action publishes to the stand-in once with the action's key; a `pending` action is refused `wrong_state` and nothing is recorded; an action of another brand is invisible (404); a command body with extra fields (`text`, `url`) is refused by the strict schema; a mismatch between the action's platform and the connection's is refused; `auth_lost` flips the connection; the reply and the logs contain no token (grep); the media bytes sent equal the stored media; `find` returns found, not found with `platformHealthy` true, and cannot-tell when the stand-in is down.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/connector/test/commands.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/connector`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(connector): publish and find, by action id only`.

### Task 10: Connections in the core: routes, the port, second factor

**Files:** Create `apps/core/src/publishing/connector-port.ts`, `connector-http.ts`, `connections.ts`, `routes/connections.ts`; modify `config.ts` (`CONNECTOR_URL`, `CONNECTOR_SECRET`), `server.ts`, `access/routes.ts`; tests `apps/core/test/connections.test.ts`.

**Interfaces:**
- `ConnectorPort` (same operations as the connector's service object) and `httpConnector(url, secret)`; tests use the connector in process over the real database and the stand-in platform.
- `GET /brands/:brandId/connections` (`view_content`): `[{id, platform, channelName, status: 'connected'|'needs_reconnect', live, accountName, expiresAt, mode}]` from `app.connection` (the core reads only that table; the reply holds no token). `POST .../connections/start {platform, code}` (`connect_accounts`, owner and brand admin) checks the second factor (`verifySecondFactorCode`), returns `{authorizeUrl}`. `GET /connections/callback?state=&code=` (signed-in user, brand taken from the state) connects and redirects to the Connections screen. `POST .../connections/:id/disconnect {code}` (second factor) revokes. `PATCH .../connections/:id {live, code}` (owner only, second factor). `POST .../connections/standin {platform}` only when the core configuration allows stand-ins (R151).
- Audit `connection.connected`, `connection.disconnected`, `connection.lost` (by the connector's report), `connection.live_changed`.

- [ ] **Step 1: Write failing tests:** start without a code or a wrong code is refused and nothing is stored; an approver gets 403, a viewer can read status and nothing else; a callback with another user's state is refused; connect then read shows `connected` and no reply anywhere holds a token string (a grep over every reply of this file); disconnect revokes at the platform (stand-in ledger shows the revoke) and the status is `revoked`; `live` can only be set by the platform owner; stand-in connect is 404 in a production-mode config; another brand's connection id is 404; each action is audited.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/connections.test.ts`. Expected: FAIL, routes missing (404).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core/test/connections.test.ts apps/core/test/route-declarations.test.ts apps/core/test/route-table.test.ts apps/core/test/role-matrix.test.ts`. Expected: PASS (every new route declared with its access).
- [ ] **Step 5: Commit** `feat(core): connect, disconnect and go live, with the second factor`.

### Task 11: Compliance profiles in the core

**Files:** Create `apps/core/src/publishing/compliance.ts`, `routes/compliance.ts`; tests `apps/core/test/compliance-profiles.test.ts`.

**Interfaces:**
- `complianceGate(client, {brandId, channel, contentType, now}): {ok: true, profileVersionId, rules} | {ok: false, code: 'no_profile'|'profile_expired', message}`: reads the brand's `market`; the approved profile's `review_date` must not have passed; the stricter reading applies where rules are silent (no rule means no extra permission).
- `GET /brands/:brandId/compliance-profiles` (`view_content`), `POST .../compliance-profiles/draft {channel}` (`onboard_brand`: owner) creates the bare draft of O4 from the brand's active `forbidden_word` rules, `PUT .../:id {rules, sources, reviewDate}` edits a draft only (a profile with rules that do not parse is 400 with a plain sentence), `POST .../:id/approve {code}` (owner, second factor) supersedes the previous approved version, sets the approver and time. Audit `compliance.profile_saved`, `compliance.profile_approved`. A nightly check in the weekly tick marks a profile whose review date passed `expired` and holds its posts (Task 19).

- [ ] **Step 1: Write failing tests:** with no profile the gate says `no_profile` in plain words; a draft does not open the gate, an approved one does; an expired review date closes it; approving needs the code and the owner; an approver or admin gets 403; editing an approved profile is refused (409 `new_version_needed`) and "edit" on it makes a new draft version; approving version 2 supersedes version 1 and a post that waited keeps checking against the new one; cross-brand 404; the draft holds the brand's forbidden words and an empty disclosure list; the audit entries exist.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/compliance-profiles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): compliance profiles, approved by the owner with a second factor`.

### Task 12: Photo rights, approved domains and the publishing settings

**Files:** Create `apps/core/src/publishing/rights.ts`, `settings.ts`, `routes/publishing-settings.ts`; modify `routes/photos.ts`, `photos/library.ts`; tests `apps/core/test/photo-rights.test.ts`, `publishing-settings.test.ts`.

**Interfaces:**
- `POST /brands/:brandId/photos/:photoId/rights {confirmed: true, peopleShown, consentNote}` (`edit_profile`), audit `photo.rights_confirmed`; a photo reply gains `rightsConfirmed`.
- `GET/PUT /brands/:brandId/publishing-settings` (permission `edit_profile`: owner and brand admin): `{postTime: 'HH:MM', lateLimitMinutes, postLink: string | null, domains: string[], market}`; `postLink` must be https on an approved domain; the default approved domain is the intake website's registrable domain and is shown, not stored; audit `brand.publishing_settings_set`.
- `rightsGate(client, brandId, versionProvenance)` returns `{ok}` or the photo's name and plain reason.

- [ ] **Step 1: Write failing tests:** confirming needs `edit_profile`; people shown with no note is 400; a retired photo cannot be confirmed; `rightsGate` fails for a post on an unconfirmed photo and for a finished picture, and passes for a text card; a post link off the approved domains is 400; `postTime` `25:00` is 400; changing settings is audited; viewers cannot read the post link.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/photo-rights.test.ts apps/core/test/publishing-settings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): recorded rights for photos, approved domains and publishing settings`.

### Task 13: The deferred blocking checks (R36)

**Files:** Modify `apps/core/src/content/post-checks.ts`, `post-edit.ts` (`recheck`), `plan-results.ts` (`checkContext`, `makePost`), `packages/shared/src/social-post.ts` (check names), dashboard `content-words.ts`; tests extend `apps/core/test/post-checks.test.ts`, `post-edit.test.ts`, `plan-results.test.ts`.

**Interfaces:**
- `PostCheckContext` gains `compliance: ComplianceGate`, `rights: RightsGate`, `domains: (host) => boolean`, `rules` unchanged. New outcome names: `accuracy`, `safety`, `compliance_profile`, `required_disclosure`, `rights_consent`, `links_approved`. The assembled text (Task 4) is what disclosure, hashtag cap, prohibited phrases and links are checked against, so what is checked is what is sent.
- `accuracy` and `safety` rows are written at write time from the Creative Director's flags on the chosen alternative (`unsupportedWording`, `unsafe`; a flagged pick is already refused by `winnerProblems`, so they record a pass with `detail {by: 'creative_director'}`). On an edit, undo, reuse or picture change: when caption, hashtags, call to action and cited facts are unchanged from the previous version the earlier rows are copied; otherwise both rows record `passed: true` with `detail {by: 'person', note: 'words edited by a person; not re-read by the reviewer'}` (R155, O6).
- `compliance_profile` and `rights_consent` rows hold `detail {profileVersionId}` and the photo id, so every checked post records its profile version.

- [ ] **Step 1: Write failing tests:** with no approved profile a clean post is `check_failed` with "No approved rules for Instagram posts in India yet." in `failed`; with a profile whose disclosure is "Ad" the profile's disclosure line is added by code to the assembled text, and the check requires each disclosure word for word in what is sent, so a post that can hold the line passes and one that cannot (over the caption limit) fails `required_disclosure`; a sixth hashtag fails the profile's cap; an unconfirmed photo fails `rights_consent`, a confirmed one passes, a text card passes; a link on `bit.ly` fails `links_approved`, a link on the brand's own domain passes; an edited caption gets the two "person" rows, a picture-only change copies the earlier rows; the four existing checks still pass and keep their names; the dashboard has a plain label for every new name; check rows of a pre-M15 waiting post are read without the new rows (nothing fails on a missing row).
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/post-checks.test.ts apps/core/test/post-edit.test.ts apps/core/test/plan-results.test.ts`. Expected: FAIL on the new expectations; the old ones pass.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core apps/dashboard`, `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): the accuracy, safety, compliance, disclosure, rights and link checks before approval`.

### Task 14: Approval schedules the post, in one transaction

**Files:** Create `apps/core/src/publishing/schedule.ts`, `command.ts`; modify `approvals/service.ts` (`ApprovalDeps.approvalHooks`), `server.ts`, `content/bulk.ts`, `content/today.ts`; tests `apps/core/test/publishing-schedule.test.ts`.

**Interfaces:**
- `approvalHooks: Map<kind, (client, ctx) => Promise<void>>` called inside `approve` after the approval row and `moveState(approved)`; for `social_post` the hook is `scheduleSocialPost`: re-runs the gate (profile, rights, links, pause date, post link, caption limit) and throws a plain `AppError` 409 (`cannot_schedule`, with the reason) so the whole approval rolls back; builds the command (`buildCommand`: assemble text, tag links with `campaignOf`, render and store the media, `altText`, `marker` = the content item id, the profile version); computes `scheduled_at` by `publishAt`; replaces the `kind='none'` outbox insert with `kind='publish'`, `state='pending'`, the existing key `md5('approval:<id>')::uuid`; moves the version `approved -> scheduled` (cause `scheduled`); audits `publishing.scheduled` with the time and what was held (no text). Other kinds keep the `none` row.
- A card in Today gains `scheduleNote` ("It will go out Wednesday 10:00.") and `blocked` (the gate's reason, so a post that cannot be scheduled shows Look closer only); `bulk` reports a gate refusal as the skipped message.

- [ ] **Step 1: Write failing tests:** approving a clean post leaves version state `scheduled`, one `publish` action `pending` with the frozen command (text equals `assemblePostText`, links tagged, media stored, scheduled_at as `publishAt`), and two history rows (`approved`, `scheduled`); the approval's audit and the scheduling audit both exist; approving with no profile is 409 `cannot_schedule` with the plain reason and nothing is written (the post still waits); approving after 10:00 on the day schedules for the rule of O2; a paused day is refused; a brief and an article keep the `none` action and stay `approved`; bulk approves two clean posts and skips the third with its reason; Today shows `scheduleNote` and `blocked`; a double approval is 409 `already_decided` and makes one action; a failure while writing the action rolls back the approval (use `afterApprovalInsert`).
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-schedule.test.ts apps/core/test/approvals.test.ts apps/core/test/bulk.test.ts`. Expected: FAIL; the old approval tests that expect state `approved` for a post are updated to `scheduled` in this task.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): approving a post schedules it with the send frozen in the outbox`.

### Task 15: Take back, stop and move a scheduled post

**Files:** Modify `content/post-edit.ts` (`undoApproval`), `content/slots.ts` (`stopSlot`, `moveSlot`), `content/slot-view.ts`; tests `apps/core/test/publishing-take-back.test.ts`, extend `slots.test.ts`, `post-undo.test.ts`, `lock-order.test.ts`.

**Interfaces:**
- `undoApproval` accepts `scheduled` as well as `approved`: in the same transaction it sets the pending action `cancelled_at`, `cancel_reason 'taken_back'`, then does what it does today (approval invalidated `undone`, new version, recheck). An action that is `submitted`, `unknown` or `confirmed` is refused 409 `cannot_undo` ("This post is being sent or has been sent, so it cannot be taken back.").
- `stopSlot` on a post that is `scheduled` (not sent) cancels the action and supersedes the version (cause `slot_stopped`); sent states keep `already_sent` (R47 closed).
- `moveSlot` on a slot whose post is scheduled changes `scheduled_at` (by `publishAt` for the new day, never earlier than now plus the lead), audit `publishing.day_changed`; refuses a paused day (`day_paused`) and a day on which the post would be late; the approval stays (O1).

- [ ] **Step 1: Write failing tests:** take back before the send time cancels the action and gives a new waiting version; take back after `submitted` is `cannot_undo` and the action is untouched; two take backs at once make one new version; stop of a scheduled slot cancels and supersedes; stop after sent is `already_sent`; move to Thursday changes `scheduled_at` to Thursday 10:00 and leaves the version `scheduled`; move onto a Tuesday under "Publish nothing on Tuesdays" is 400 `day_paused`; the dispatcher's pick query never returns a cancelled action; a lock-order test pairs take back with dispatch, move with take back, and stop with move.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-take-back.test.ts apps/core/test/slots.test.ts apps/core/test/post-undo.test.ts apps/core/test/lock-order.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): take back, stop or move a post that is scheduled and not yet sent`.

### Task 16: The dispatcher and its gate

**Files:** Create `apps/core/src/publishing/gate.ts`, `dispatch.ts`; modify `routes/worker.ts` (`POST /worker/publishing/dispatch-due`), `server.ts`; worker `src/publishing.ts`, `core-client.ts` (`dispatchDue`), `main.ts` (poll every 30 seconds, `PUBLISH_POLL_SECONDS` for tests); tests `apps/core/test/publishing-dispatch.test.ts`, `apps/worker/test/publishing.test.ts`.

**Interfaces:**
- `gateFor(client, action, now): null | {hold: HoldReason; message: string} | {cancel: CancelReason; message: string}` in this order: version no longer `scheduled` or not the item's current version, or approval missing, invalidated or for a different hash than the version or the command: cancel (`version_changed`); brand not active or a brand or channel kill switch: hold `kill_switch`; shadow: hold `shadow` (Task 18); no `connected` connection or not `live` where mode is real: hold `no_connection` / `connection_lost` / `not_live`; no profile or an expired one: hold `no_profile`; the rights, links and facts checks again with current data: cancel `checks_failed` and invalidate the version (approval cancelled, owner told, as a fact change does); a paused day: hold `paused_day`; the platform's posts-per-day limit reached: hold `rate_limit`; late: hold `late`.
- `dispatchDue(pool, deps, now)`: peeks due pending action ids (no lock), then per action in its own transaction takes the locks in the R146 order, calls `gateFor`; a hold writes `hold_reason` (and clears it when the cause is gone, so the tick releases by itself); a cancel writes `cancelled_at`; otherwise sets `state='submitted'`, `submitted_at`, `attempts+1` and writes an `action_attempt` row, and commits; then calls `connector.publish`; then, in a new transaction (locks again), records the outcome: `accepted` -> action `confirmed` with post id and url, `app.publication` row, version `scheduled -> published`, audit `publishing.published`; `refused` -> action `failed` with the plain reason, version stays `scheduled`, owner told; `not_sent` -> back to `pending` with `next_attempt_at` by the rising delays (1, 5, 15, 60 minutes, at most 4 tries, then `failed`); `auth_lost` -> connection lost, action held `connection_lost`; `unknown` -> Task 17. Returns counts. An action `submitted` for more than 2 minutes with no outcome is treated as `unknown` by the same sweep (Task 17).
- The worker poll holds no token and no business data: it only calls the core route and logs counts.

- [ ] **Step 1: Write failing tests:** a due clean action is published once to the stand-in (ledger one post with the frozen text), the action `confirmed`, the version `published`, a `publication` row with the profile version; an action not yet due is untouched; each gate branch with its expected outcome (version changed, approval invalidated, hash mismatch in the command, kill switch brand and channel, no connection, connection needs reconnect, not live, no profile, rights removed, a retired fact, a paused day, late) sends nothing and records the plain reason; a hold clears and the post is sent on the next tick when the cause clears (connect, then dispatch); two `dispatchDue` calls at once send one post; `refused` leaves `failed` with the version `scheduled`; `not_sent` retries at the rising delays and stops after four; the worker poll calls the route and a failing core is logged by name only.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-dispatch.test.ts apps/worker/test/publishing.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core apps/worker`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): the dispatcher re-checks everything, sends once and records the post id`.

### Task 17: Unknown, reconciliation, manual resolution, try again

**Files:** Create `apps/core/src/publishing/reconcile.ts`, `resolve.ts`; extend `dispatch.ts`, `routes/publishing.ts`, `routes/worker.ts` (`/worker/publishing/reconcile-due`); tests `apps/core/test/publishing-reconcile.test.ts`.

**Interfaces:**
- On `unknown` (and on a `submitted` action with no outcome for 2 minutes): action `unknown`, version `scheduled -> publish_unknown`, alert `publish_unknown` (existing alert mechanism, severity 2), audit. Never sent again while unknown.
- `reconcileDue(pool, deps, now)`: for each unknown action whose `next_attempt_at` passed, calls `connector.find`; `found` -> `confirmed`, version `publish_unknown -> published`, `publication` row; `not_found` twice 5 minutes apart with `platformHealthy` -> action back to `pending` (new `next_attempt_at`, `attempts` kept, a cap of 3 sends in all), version `publish_unknown -> scheduled`; `cannot_tell` or not found once -> next try at 1, 5, 15, 30, 60 minutes; five tries used -> `needs_hand` (hold reason `needs_hand`, alert `publish_unresolved`, severity 1).
- `POST /brands/:brandId/publishing/actions/:actionId/resolve {outcome: 'posted'|'not_posted', link?}` (`approve_content`): inserts `manual_resolution`, then the same moves as above; `POST .../retry` (a `failed` action: new action row with key `md5('approval:<id>:retry:<n>')`, same frozen command); `POST .../send-now` (a `late`-held action: sets `scheduled_at = now`, the gate runs as usual) and `POST .../take-back` is the existing undo.

- [ ] **Step 1: Write failing tests:** `timeout_after_accept`: unknown, version `publish_unknown`, one post in the ledger, reconcile finds it, the version is `published`, still one post; `timeout_before_accept`: unknown, ledger empty, the first not-found does nothing, the second (5 minutes later) puts the action back to pending, the next dispatch sends once and the ledger holds one; a connector down (`cannot_tell`) five times gives `needs_hand` and an alert, and the action is never sent; a crash after `submitted` (the `afterSubmitted` hook throws) leaves `submitted`, the 2-minute sweep makes it unknown; manual `posted` and `not_posted` each audited with who; `not_posted` requeues once and a fourth send is refused (cap of 3); `retry` on `failed` makes a new action with a new key and the old one stays as history; a viewer gets 403; cross-brand 404.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-reconcile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core apps/worker`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): an unknown send is reconciled or settled by hand, never sent twice`.

### Task 18: Shadow mode end to end, and the channel kill switch

**Files:** Create `apps/core/src/publishing/shadow.ts`; modify `gate.ts`, `routes/killswitch.ts` (shadow-mode route), `killswitch/service.ts` (comment and `channel` semantics), `routes/publishing.ts`; tests `apps/core/test/publishing-shadow.test.ts`, extend `killswitch.test.ts`.

**Interfaces:**
- In shadow, `dispatchDue` runs the whole gate except the connection, builds the request (the frozen command plus the adapter's `prepare`, no network, no connector call) and writes an `action_attempt` of kind `shadow` holding the exact text, picture hash, time and platform; the action stays `pending` with `hold_reason 'shadow'`. A shadow attempt is written once per action.
- `GET /brands/:brandId/publishing` includes `shadow: [{actionId, wouldHaveSentAt, text, picture, platform}]`.
- Turning shadow off (`PATCH .../shadow-mode`): in the same transaction every action held by `shadow` is cancelled (`shadow_ended`) and its post taken back to waiting (the take-back path, as the platform owner), the reply says how many, and the Safety screen asks first (Task 22).
- A kill switch with scope `channel` and target a platform holds that platform's pending actions at the gate (`kill_switch`); it still holds no jobs. Releasing it lets the next tick send within the late limit.

- [ ] **Step 1: Write failing tests:** with shadow on, a due action is not sent, the stand-in ledger stays empty and the connector is never called (a spy on the port), the shadow record holds the exact text and picture and appears once however many ticks run; shadow on with no connection at all still records; turning shadow off cancels the held actions and leaves the posts waiting with new versions, and nothing is sent in the next tick; a channel switch on `instagram` holds an Instagram action and not a Facebook one; release lets it go; a brand switch still holds everything; setting shadow needs the platform owner (existing); the audit has `publishing.shadowed` once per action.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-shadow.test.ts apps/core/test/killswitch.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): shadow mode records what it would have sent and sends nothing`.

### Task 19: Holds and invalidation when the world changes

**Files:** Create `apps/core/src/publishing/holds.ts`; modify `content/invalidate.ts`, `onboarding/facts-rules.ts` (rule changes), `compliance.ts`, `routes/worker.ts`; tests `apps/core/test/publishing-holds.test.ts`.

**Interfaces:**
- A cited fact retired or reworded (existing `invalidateFactCitations`) also cancels the scheduled version's pending action in the same transaction (`cancel_reason 'fact_changed'`); a safety rule added or changed re-runs the code checks on every scheduled post of the brand and invalidates (approval cancelled, owner told) any that now fail; a profile superseded or expired holds every scheduled post of that channel until it is re-checked against the new version (a post that passes keeps its schedule, one that fails is invalidated); a connection lost or disconnected holds its posts (derived by the gate) and raises one alert per connection; a platform owner's notice on each.
- A weekly sweep in the existing tick marks overdue profiles `expired`.

- [ ] **Step 1: Write failing tests:** retire a fact: the scheduled post is `invalidated`, its approval cancelled, its action cancelled, the owner notified, nothing sent; add a forbidden word that the post's text uses: invalidated; add one it does not use: untouched; approve profile v2 whose disclosure the post lacks: the post is re-checked and invalidated with a reason; expire the profile: held `no_profile`, then approve a new one and the post sends; disconnect the connection: held `no_connection`, reconnect, sent on the next tick; one alert per lost connection however many posts wait.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-holds.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): a change to a fact, rule, profile or connection stops what is scheduled`.

### Task 20: Publishing reads, and the Publishing and Connections screens

**Files:** Create `apps/core/src/publishing/reads.ts`, `routes/publishing.ts` read routes; dashboard `screens/Publishing.tsx`, `Connections.tsx`, `publishing-words.ts`, the two route pages; modify `api/schemas.ts`, `frame/SideMenu.tsx`, `audit-words.ts`; tests `apps/core/test/publishing-reads.test.ts`, `apps/dashboard/test/publishing.test.tsx`, `connections.test.tsx`.

**Interfaces:**
- `GET /brands/:brandId/publishing` (`view_content`): `{scheduled: Row[], needsYou: Row[], published: Row[] (last 30), shadow: Row[], approvedNeverScheduled: Row[]}`; `Row = {actionId, itemId, versionId, title, channel, when, state: 'scheduled'|'held'|'late'|'failed'|'checking'|'needs_hand'|'published', reason, link|null, standIn: boolean, canSendNow, canTakeBack, canRetry, canResolve}` in plain words.
- Publishing screen (menu entry for owner, admin, approver, viewer): sections "Going out", "Needs you" (with plain reasons and the buttons Send now, Take back, Try again, "It was posted", "It was not posted"), "Published" (link to the post, "Sent to the test stand-in" label where `standIn`), "Held by shadow mode" (the exact text and picture of what would have been sent), and "Approved before publishing existed" with Take back (the M14 posts left in `approved`). Connections screen (owner, admin): a row per platform with status, "Connect" (asks for the 6-digit code), "Disconnect", "Go live" (owner), "Reconnect" on a lost one, and the words of O10 ("Not yet run against the platform").

- [ ] **Step 1: Write failing tests:** the read groups rows correctly for each state and gives each button only to who may use it; a viewer sees no button; the Connections screen shows each status in words, no token, no id; Connect asks for the code before calling the route; the shadow section shows the text; every new audit action has a label (the existing every-action-has-a-word test); the menu has the new entries for the four roles and not for the sales contact.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/publishing-reads.test.ts apps/dashboard/test/publishing.test.tsx apps/dashboard/test/connections.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core apps/dashboard`, typecheck, lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): Publishing and Connections screens`.

### Task 21: The calendar's published state, Today, the post review, the banner

**Files:** Modify `content/slot-view.ts` (`viewOf`: scheduled, held, published, checking, failed), `routes/content-plan.ts`, dashboard `Calendar.tsx`, `Today.tsx`, `PostReview.tsx`, `PostPreview.tsx`, `frame/StatusBanner.tsx`, `routes/status.ts` (`connectionsLost`), `content-words.ts`, `styles/globals.css`; tests extend `apps/core/test/slots.test.ts`, `content-plan-routes.test.ts`, `apps/dashboard/test/calendar.test.tsx`, `today.test.tsx`, `post-review.test.tsx`, `frame.test.tsx`.

**Interfaces:**
- Slot views gain `scheduled` ("Goes out Wed 10:00"), `published` ("Published", link), `checking`, `failed`, `held` reasons. The calendar legend sentence about publishing being switched on is replaced by what is true (shadow: "Shadow mode is on: nothing is sent"). Buttons "Approve this day (N)" and "Approve this week (N)" (O11) call `approve-bulk` for the period's passed posts and list skipped ones. Moving a scheduled slot says "The approval stays; it will go out on Thursday 10:00." The post review shows "Scheduled for ...", "Published ... (link)", "Held: <reason>", "Being sent", and Undo approval until sent with the line "You can take this back until it is sent." The review of an edited post says "You changed the words. The platform did not re-read your words for accuracy and safety; you are the check." (O6). A lost connection adds a banner "Instagram is disconnected; posts for it are held. Reconnect."

- [ ] **Step 1: Write failing tests:** a scheduled, a published (with link), a held-by-shadow and a failed slot each render their words under the right day; a viewer has no buttons; "Approve this day" counts only passed posts of that day and posts the right items; moving a scheduled slot says the approval stays; the post review shows Undo for `scheduled` and none for `published`; the edited-words line appears for an edited version only; the banner appears when the status reply lists a lost connection; an old plan reply without the new keys still parses.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/core/test/slots.test.ts apps/core/test/content-plan-routes.test.ts apps/dashboard`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/core apps/dashboard`, typecheck, lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): the calendar, Today and the review say what is scheduled and published`.

### Task 22: Compliance, rights and settings screens; shadow wording

**Files:** Create `screens/ComplianceProfiles.tsx`, `PublishingSettings.tsx`, the two route pages; modify `Photos.tsx` (confirm right), `Safety.tsx` (shadow text and the confirm before turning it off), `BrandSettings.tsx` links, `api/schemas.ts`; tests `compliance.test.tsx`, `publishing-settings.test.tsx`, extend `photos.test.tsx`, `safety.test.tsx`.

**Interfaces:**
- Compliance screen (owner): per channel the profile in words, status, review date, the draft form (disclosures one per line, prohibited phrases one per line, hashtag limit, sources note), "Approve" asking for the code and saying "You are signing this off as the legal approver until a lawyer reviews it." Publishing settings (owner, admin): posting time, late limit in hours, post link, approved domains. Photos: "Confirm it is ours" with the people question; a photo without it shows "Not confirmed: posts using it cannot be approved." Safety: "With shadow mode on, posts are approved and scheduled but nothing is sent. The exact text is kept under Publishing." and, when turning it off with held posts, a confirm listing how many will be taken back.

- [ ] **Step 1: Write failing tests:** approving a profile calls the route only after the code is entered; a draft with an unparsable list shows the core's sentence; the settings form refuses a post link off the domains with the core's sentence; the photo shows its rights state and the confirm sends the people note; the shadow-off confirm names the count and "Keep shadow mode on" changes nothing; an approver sees none of these forms.
- [ ] **Step 2: Run, see them fail.** Run: `npx vitest run apps/dashboard`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run apps/dashboard`, typecheck, lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): compliance profiles, photo rights, publishing settings, shadow wording`.

### Task 23: The failure tests, isolation and lock order

**Files:** Create `apps/core/test/publishing-failures.test.ts`; extend `cross-brand.test.ts`, `route-declarations.test.ts`, `lock-order.test.ts`, `audit-words` test; connector `apps/connector/test/isolation.test.ts`.

**Interfaces:** a test world that starts the real connector in process over the test database, the stand-in platform on a free port and the core stack, with a helper `publishWorld()` in `apps/core/test/publishing-support.ts` (connects a stand-in connection, makes a scheduled post, advances the clock).

- [ ] **Step 1: Write the spec's failure tests:** (a) timeout: accepted by the platform, reply lost, reconciled, one post; (b) duplicate: two dispatchers and a replayed idempotency key give one post and a counted duplicate in the ledger; (c) revoked token: the stand-in revokes, the send is `auth_lost`, the connection `needs_reconnect`, the post held, the banner status set, reconnect resumes and sends once; (d) refusal: permanent refusal leaves `failed`, nothing retried; (e) crash between submitted and outcome; (f) kill switch set between claim and send holds it (the connector is told nothing); (g) every new route is 404 for another brand's ids and 403 for a viewer; (h) the lock-order pairs of Task 15 plus dispatch against stop, dispatch against shadow-off, reconcile against manual resolve.
- [ ] **Step 2: Run, see them fail or pass as the earlier tasks left them.** Run: `npx vitest run apps/core/test/publishing-failures.test.ts apps/core/test/cross-brand.test.ts apps/core/test/lock-order.test.ts apps/connector`. Expected: PASS for what Tasks 14 to 19 built; any FAIL is a defect to fix in the owning module before this task is done, with the failing test kept.
- [ ] **Step 3: Fix what the tests find.**
- [ ] **Step 4: Run** `npm run verify`. Expected: PASS, test counts recorded for the docs.
- [ ] **Step 5: Commit** `test: timeout, duplicate, revoked token, crash and isolation for publishing`.

### Task 24: The browser test, desktop and phone

**Files:** Create `apps/dashboard/e2e/publishing.spec.ts`, `publishing-phone.spec.ts`; modify `stack.ts` (start the connector on 3413 and the stand-in platform on 3414 with `ALLOW_STANDIN=true`, a generated master key file in the temp folder, `PUBLISH_POLL_SECONDS=1`), `control.ts` (`standInLedger()`, `standInScript()`, `tickPublishing()`), `approval-journey.ts` where Approve now schedules.

- [ ] **Step 1: Write the specs (stand-in model, as `content.spec.ts`):** the owner confirms a photo's rights, approves a compliance profile (code entered), connects the stand-in Instagram, plans the week, approves a post; the calendar shows "Goes out ..."; Take back and approve again; the control route advances the clock to the send time; the Publishing screen and the calendar show Published with a link and the ledger holds exactly one post with the tagged link and the stated text; a second tick adds none. A second brand in shadow mode: the same journey, the ledger stays empty, "Held by shadow mode" shows the exact text, turning shadow off takes the post back. Unknown: script `timeout_after_accept`, the item shows "checking", then Published, one ledger entry. Revoked token: the banner and held state, reconnect, sent once. A viewer sees status and no buttons. Phone project: the same by touch, `expectNoHorizontalScroll` on Publishing, Connections, Calendar and Home.
- [ ] **Step 2: Run, see them fail.** Run: `/opt/mkt-dev/server-run-browser.sh "npm ci && npm run e2e"`. Expected: FAIL, new specs fail on missing screens or stack support.
- [ ] **Step 3: Fix the support code until green**, all earlier specs still passing (`E2E_REUSE_BUILD=1` while writing).
- [ ] **Step 4: Run the whole suite.** Expected: PASS, desktop and phone, with the count and time recorded.
- [ ] **Step 5: Commit** `test: an approved post reaches the stand-in once; shadow sends nothing`.

### Task 25: Docs, operations, the roadmap

**Files:** Modify `docs/progress.md` (section "Phase 3, milestone 15: Publishing": table of items and evidence, rulings R143 onwards, the owner's answers to O1 to O12, known and deferred), `docs/operations.md` ("Production steps at the end of milestone 15"), `docs/app-flow/2026-10-04-app-flow.md` (5.5 and 5.7 only where behaviour differs), `infra/prod/compose.yaml`, `Dockerfile` (target `connector`), `secrets.example/connector.env.example`, `docs/dev-environment.md` (the connector and stand-in ports), the roadmap artifact.

- [ ] **Step 1: Write the docs.** Operations must say: three migrations (0037 to 0039; brief locks on `app.brand` and `app.outbox_action`: deploy when idle); a new database role `mkt_connection` with its own password in `roles.env` and `ops prepare`; a new container `connector` on its own network reaching the database and the platforms only, no port published; a root-only master key file (`openssl rand -hex 32`, mode 0600, backed up apart from the database backup, because losing it loses every token); `CONNECTOR_URL` and `CONNECTOR_SECRET` in `core.env`; the proxy lets `/api/v1/media/` through unauthenticated (used only after Instagram go-live); no agent release; shadow stays on for Aztek until the owner decides; the posts M14 left `approved` appear under "Approved before publishing existed" and are taken back by the owner; `ALLOW_STANDIN` stays unset in production. Go-live is a separate, later step per channel (D1 to D4, a sandbox run, a live switch with the second factor, the first post confirmed by hand).
- [ ] **Step 2: Pull request** (when the owner says; the owner has authorised push and merge once verified), CI green (verify and e2e).
- [ ] **Step 3: Deploy to production** by the M12 to M14 manual method, only when the owner says; rehearse the new container on staging first.
- [ ] **Step 4: Click-through with the owner** on Aztek in shadow mode: confirm a photo's right, read and approve the profile, approve a post, see "would have sent" with its tagged link and picture, take it back, turn shadow off and on.

---

## Rulings (engineering, mine unless the owner overrides)

- **R143 The outbox is the queue; the pg-boss `publishing` class is not used in M15.** A queued job needs a run, an agent pin, an attempt token and a result type, none of which a send has; the outbox already has the states, the idempotency key and a safe single claim (`for update skip locked`). Cost if wrong: retry and backoff are our own code (small, tested in Task 16).
- **R144 Holds are derived.** The dispatcher recomputes the gate each tick and sets or clears `hold_reason`; nothing releases by a separate event. Cost if wrong: a held post is looked at every 30 seconds (cheap, indexed).
- **R145 The core owns the action's state; the connector owns tokens and platform speech.** The connector has no right on content, approvals or facts; it reads the frozen command and media of a `submitted` action only. Cost if wrong: one more internal call per send.
- **R146 One lock order for publishing:** brand row (shared), job rows, slot, item, version state, outbox action, approval request, audit chain. The dispatcher and reconciler peek without a lock and then lock in this order; take back, stop and move already hold the item and state before touching the action.
- **R147 The send is frozen at approval.** The assembled text, tagged links, picture hash, time, profile version and platform are written to `outbox_action.command` in the approval's transaction and cannot change (trigger); what the approver saw is what is sent, and a later change to the brand's post link or time does not alter an approved post. A change of day is the one allowed edit and goes through a function that rewrites `scheduled_at` only.
- **R148 A permanent refusal leaves the version `scheduled` with its action `failed`.** No new version state; Today and Publishing show "Could not be sent: <reason>" with Try again and Take back. Try again is a new action with a new key; the old one stays as history.
- **R149 `scheduled -> superseded` is a new transition** so a post that was never sent can be taken back, stopped or replaced. A sent one cannot.
- **R150 The compliance profile version is not in the hashed payload** (spec 5.2 said it would be): a profile change would otherwise change every waiting post's hash. It is recorded in each `check_result` detail, in the frozen command and in `app.publication` (guidelines 15.2 and 16.1).
- **R151 Stand-in connections exist only where configuration allows them** (`ALLOW_STANDIN`, accepted only under `NODE_ENV` test or development, like the model stand-in). Production configuration refuses to start with it set.
- **R152 Shadow mode keeps the whole path except the network.** The gate, the assembly, the tagging and the picture run, so the shadow period tests our code on real content; the stand-in is not used in shadow, because it would make a held post look sent.
- **R153 Media rasterizer:** `@resvg/resvg-js` if the Task 5 spike shows it draws our text and WebP photos; otherwise stop and ask the owner (a headless-browser step is heavier and not in the production image).
- **R154 The `channel` kill switch now holds publishing** (it held nothing before). It still holds no jobs.
- **R155 Accuracy and safety rows are the reviewer's flags carried, or a person's note after an edit (O6).** Cost if wrong: see O6.
- **R156 Real backends are written and switched off.** They are code from documentation; the first live run per platform will be a separate, supervised step.
- **R157 Times are India time (+05:30, no daylight saving) in M15.** The brand's posting time is a wall-clock time; a brand in another zone needs a timezone column later.
- **R158 Send counts and delays:** four tries for "certain nothing was sent" (1, 5, 15, 60 minutes), five reconciliation looks (1, 5, 15, 30, 60 minutes), at most three sends of one approval. Constants in `packages/shared/src/publishing.ts`; changing one is a one-line change.

## Self-review

- **Coverage:** connection service with encrypted tokens, connect, refresh, revoke (T1, T6, T8, T10); approval creating a scheduled version and an outbox action in one transaction (T14); dispatcher that re-checks the hash, idempotency key, post id (T16); timeout to unknown with reconciliation and manual resolution (T17); link tagging by code (T4, T14); adapters with a real and a stand-in backend (T7); shadow mode end to end (T18, T22); compliance-profile gate (T3, T11, T13, T16); R36 checks (T13); calendar published state and per-day and per-week approval (T21); what moving an approved post's day does (T15, O1); pause_dates at publishing (T4, T14, T15, T16); failure tests and browser proof (T23, T24); docs and production steps (T25).
- **Names used in every task:** `platformOfChannel`, `tagLinks`, `assemblePostText`, `publishAt`, `preparedCommandSchema`, `PublishOutcome`, `complianceGate`, `rightsGate`, `gateFor`, `dispatchDue`, `reconcileDue`, `ConnectorPort`, `approvalHooks`, `hold_reason`, `scheduled_at`, `post_media`, `publication`.
- **Not verified:** the rasterizer on our template (Task 5 spike); the real platforms' request and reply shapes (documentation only); helper names in the test support files; that no existing test relies on a post staying `approved` after approval (Task 14 updates those it finds); that the proxy can let the media path through unauthenticated (an ops step).
