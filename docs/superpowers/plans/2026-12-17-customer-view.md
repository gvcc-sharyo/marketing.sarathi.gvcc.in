# Customer account and view (Phase 3S, slice 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the owner chose native execution) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-serve customer signs in once, sees all their businesses, switches between them, and works in a short customer menu (Home, Approvals, Calendar, Content, Agents, Spending, Reports, Account) built from the screens that already exist.

**Architecture:** No new role. A customer is a `brand_admin` of a brand whose new flag `app.brand.self_serve` is true (R204). The dashboard picks the customer menu and plain wording from that flag. A small catalogue of services and a per-business list of bought services give "My services". Two new read routes (`/account/businesses`, `/brands/:id/spending`) and one signed-in invite route are added. Everything else reuses `home`, `agents`, `inbox`, `calendar`, `content`, `search`, `killswitch` and the cost ledger.

**Tech Stack:** TypeScript, Express 5 RouteTable, node-pg-migrate SQL, Next.js dashboard, vitest (real Postgres stack in core tests, happy-dom in dashboard tests), Playwright e2e.

**Spec:** `docs/mockups/{customer-home,c-businesses,activity,spending,c-account}.html`; rulings R188 to R200 in `docs/progress.md`; gap map of 2026-12-17 (this session).

## Global Constraints

- No new membership role: the PRD 16.1 access table and `apps/core/src/access/permissions.ts` stay unchanged (a test reads the PRD table).
- Brand isolation by RLS on every new table with `brand_id`; new tables are granted to `mkt_app` only as needed and are `force row level security`.
- Money leaves the core as `{usdMicros, inrMicros}` strings; the dashboard formats with `formatMicros` / `formatMoney` (`apps/dashboard/src/screens/format.ts`).
- Plain words for customers: sentence case, no "agent definition", "run", "job", "dead letter", "hash". Menu items appear only when their screen works (no dead links).
- The dev, staging and production addresses never appear in the repo.
- Stop and pause reuse the existing kill switch, which needs a 6-digit second-factor code; the customer enters it. Service-level stop is slice 4.
- Every behaviour change starts with a test that fails first.

## Review Focus

- A customer with two businesses must never see the other business's agents, spend, services or approvals (RLS plus 404 for a non-member), including via `/account/businesses`.
- A signed-in user who accepts an invite for a second business keeps one account and both memberships; a wrong email or a used token is refused.
- A customer business with no services bought yet, no runs, no spend and no connected accounts shows clear empty states, not blanks or errors.
- A paused business (kill switch) shows "Stopped by you" on Home and in the businesses list, and `Stop all` becomes `Start again`.
- Staff-run brands (Aztek, 11oils; `self_serve = false`) keep today's menu and screens unchanged.

---

### Task 1: Self-serve flag, service catalogue, bought services (migration 0040)

**Files:**
- Create: `packages/db/migrations/0040_customer_view.sql`
- Test: `packages/db/test/customer-view-schema.test.ts`

**Interfaces:**
- Produces: `app.brand.self_serve boolean not null default false`; `app.service(key text primary key, name text not null, plain text not null, sort int not null)` seeded with `seo`, `geo`, `aeo`, `meta`, `google`, `linkedin`, `x`, `content` (read by all, no brand_id); `app.brand_service(id uuid pk, brand_id uuid not null refs app.brand, service_key text not null refs app.service, state text not null check in ('setting_up','working','paused','ended') default 'setting_up', period_start date, period_end date, monthly_fee_inr_micros bigint, created_at timestamptz default now(), unique (brand_id, service_key))` with `brand_isolation` policy (RLS forced), `grant select, insert, update on app.brand_service to mkt_app`, `grant select on app.service to mkt_app, mkt_readonly`. Down migration drops them.

- [ ] **Step 1: Write the failing test.** `site-report-schema.test.ts` is the model: `self_serve` defaults false; `app.service` holds the 8 keys; a `brand_service` row for brand A is invisible under `app.brand_id` of brand B; a duplicate `(brand_id, service_key)` is refused; a bad state is refused; down then up round-trips.
- [ ] **Step 2: Run it.** `pnpm --filter @mkt/db vitest run test/customer-view-schema.test.ts`. Expected: FAIL (relation does not exist).
- [ ] **Step 3: Write the migration** with the interfaces above.
- [ ] **Step 4: Run it.** Expected: PASS. Also run `pnpm --filter @mkt/db test` for the whole package: PASS.
- [ ] **Step 5: Commit** `feat(db): self-serve flag, service catalogue and bought services (0040)`.

### Task 2: Brand reply carries `selfServe`; owner creates a customer business

**Files:**
- Modify: `apps/core/src/routes/brands.ts` (GET `/brands`, GET `/brands/:brandId` add `selfServe: boolean`; add `POST /brands`)
- Modify: `apps/dashboard/src/api/schemas.ts` (brand schemas add `selfServe`)
- Test: `apps/core/test/brands.test.ts`

**Interfaces:**
- Produces: `POST /brands` access `platform_owner`, body `{name: string(1..120), slug: string /^[a-z0-9-]{3,60}$/}` creates the brand with `app.create_brand(name, slug)`, sets `self_serve = true`, audit `brand.created`, returns 201 `{id, name, slug, selfServe: true}`; 409 `slug_taken`. `VisibleBrand` gains `selfServe`.
- Consumes: Task 1 column.

- [ ] **Step 1: Failing tests** in `brands.test.ts`: owner POST makes a brand that `GET /brands/:id` returns with `selfServe: true`; a non-owner gets 403; duplicate slug 409; staff brands report `selfServe: false`; the member list of `GET /brands` carries the flag.
- [ ] **Step 2: Run** `pnpm --filter @mkt/core vitest run test/brands.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse the audit helper used by other owner routes; set `self_serve` in the same transaction as create.
- [ ] **Step 4: Run.** Expected: PASS; run the whole core suite for `brands`-dependent tests.
- [ ] **Step 5: Commit** `feat(core): brand reply carries selfServe; owner creates a customer business`.

### Task 3: Accept an invite while signed in (second business, same account)

**Files:**
- Modify: `apps/core/src/routes/invites.ts`, `apps/core/src/auth/invites.ts`
- Modify: `apps/dashboard/src/auth/` invite acceptance screen (`app/(auth)/invite/[token]/page.tsx` and its form) to offer "Add to my account" when signed in
- Test: `apps/core/test/invites.test.ts`

**Interfaces:**
- Produces: `POST /invites/accept-signed-in` access `enrolled`, body `{token}`: redeems the invite for the signed-in user only if the invite email equals the account email (case-insensitive); inserts the membership via `app.redeem_invite`; 200 `{brandId, role}`; 404 for an unknown, used or expired token; 403 `invite_for_other_email` on a different email; 409 `already_member`.

- [ ] **Step 1: Failing tests:** new invite for a user who already has a brand adds a second membership and `loadPrincipal` lists both; different email is refused and no membership is created; reused token 404; already a member 409.
- [ ] **Step 2: Run.** Expected: FAIL (404 route).
- [ ] **Step 3: Implement** by reusing `app.redeem_invite` and the token hashing in `acceptInvite`; do not create a user.
- [ ] **Step 4: Dashboard:** the invite page, when a session exists and its email matches, shows one button "Add this business to your account" that calls the route and goes to `/`. Component test with happy-dom.
- [ ] **Step 5: Run** core and dashboard suites for invites. PASS. **Commit** `feat(auth): accept an invite for another business while signed in`.

### Task 4: Services of a business and the businesses list (core)

**Files:**
- Create: `apps/core/src/routes/customer.ts`, register in `apps/core/src/api.ts`
- Test: `apps/core/test/customer.test.ts`

**Interfaces:**
- Produces:
  - `GET /brands/:brandId/services` access `{permission: 'view_content'}` returns `{items: Array<{key, name, plain, state: 'setting_up'|'working'|'paused'|'ended', paused: boolean, periodStart: string|null, periodEnd: string|null, monthlyFeeInrMicros: string|null}>}` joined with the catalogue, ordered by `sort`; `paused` is true when a brand-scope kill switch is active or the service's state is `paused`.
  - `GET /account/businesses` access `enrolled` returns `{items: Array<{id, name, slug, role, selfServe, status, stopped: boolean, waitingForYou: number, services: string[] (keys), costThisMonth: {usdMicros, inrMicros}}>}` for every membership of the signed-in user (platform owner: customer brands with `self_serve`); `waitingForYou` uses `awaitingApproval` from `agents/reads.ts` and is 0 for roles without `approve_content`; each brand is read inside its own `withBrand`.
  - `PUT /brands/:brandId/services` access `platform_owner`: body `{services: Array<{key, state?, periodStart?, periodEnd?, monthlyFeeInrMicros?}>}` upserts `brand_service` rows (the way checkout will later); audit `brand.services_set`. Unknown key 422.
- Consumes: Task 1 tables, Task 2 flag.

- [ ] **Step 1: Failing tests** with the `cast` helpers: the member sees their own services (empty list for none); a stranger gets 404; `account/businesses` for a user with two brands lists both with correct `waitingForYou` and never a third; the owner `PUT` then member `GET` round trip; non-owner `PUT` is 403; paused flag follows a brand kill switch.
- [ ] **Step 2: Run** `pnpm --filter @mkt/core vitest run test/customer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the three routes.
- [ ] **Step 4: Run.** PASS. **Commit** `feat(core): services of a business and the account's businesses list`.

### Task 5: Spending read (core)

**Files:**
- Modify: `apps/core/src/routes/customer.ts`; add reader `spendingFor` in `apps/core/src/agents/reads.ts`
- Test: `apps/core/test/customer.test.ts`

**Interfaces:**
- Produces: `GET /brands/:brandId/spending?month=YYYY-MM` access `{permission: 'edit_profile'}` returns `{month, from, to, agentWork: {total: Money, byAgent: Array<{agent, cost: Money}>}, fee: {monthlyInrMicros: string|null, periodStart: string|null, periodEnd: string|null}, aiTools: null, ads: null}`; month defaults to the current UTC month (`monthStart`); `aiTools` and `ads` stay null until slice 3 and 5.
- Consumes: `cost_ledger` query shape in `reads.ts:55-58`; `brand_service` fees (sum of `monthly_fee_inr_micros` of non-ended rows).

- [ ] **Step 1: Failing tests** with `seedRun`/`seedCall`: two agents' costs appear per agent and in total for the month; last month's rows are excluded by `month`; another brand's rows never appear; no rows gives total 0 and empty `byAgent`; bad `month` 422; viewer 403.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS.
- [ ] **Step 5: Commit** `feat(core): spending read for a business`.

### Task 6: Customer menu, switcher for anyone with several businesses, front page

**Files:**
- Modify: `apps/dashboard/src/frame/SideMenu.tsx`, `gating.ts`, `Frame.tsx`, `TopBar.tsx`, `BrandSwitcher.tsx`, `app/(app)/page.tsx`, `screens/AllBrands.tsx`
- Create: `apps/dashboard/src/screens/Businesses.tsx`, `app/(app)/businesses/page.tsx`
- Test: `apps/dashboard/test/side-menu.test.tsx`, `gating.test.ts`, `businesses.test.tsx`

**Interfaces:**
- Produces: `menuFor(role: MenuRole, kind: 'customer'|'prospect' = 'customer', selfServe = false): Entry[]` returning, when `selfServe` and role is `brand_admin`, exactly: Home (`/b/:id`), Approvals (`/inbox`), Calendar, Content, Agents, Spending (`/spending`), Reports (`/search`, label "Reports"), Account (`/account`); staff menus unchanged. `switcherBrands(who, brands)` returns the brand list when `platformOwner` or when the user holds two or more memberships. `Businesses({})` renders the `GET /account/businesses` items as cards (name, services, waiting count, "AI content and ads" line shows nothing until slice 3 except the month's agent work, "Stopped by you" when `stopped`), each linking `/b/:id`. Front page `/`: one business redirects to it; several show `Businesses`.
- Consumes: Tasks 2 and 4. `Frame.tsx` passes `brand.selfServe` to `SideMenu`.

- [ ] **Step 1: Failing tests:** `menuFor('brand_admin','customer',true)` equals the eight entries by label and path; `menuFor('brand_admin','customer',false)` equals today's list; `switcherBrands` for a two-membership non-owner returns the list and for a one-membership user returns null; `Businesses` renders two cards, an empty state ("You have no businesses yet.") and a stopped label.
- [ ] **Step 2: Run** `pnpm --filter @mkt/dashboard vitest run test/side-menu.test.tsx test/gating.test.ts test/businesses.test.tsx`. FAIL.
- [ ] **Step 3: Implement.** The switcher's "All brands" option becomes "All businesses" and goes to `/businesses` for customers. The top bar shows the customer business name.
- [ ] **Step 4: Run** the dashboard suite. PASS. **Commit** `feat(dashboard): customer menu, business switcher and businesses page`.

### Task 7: Customer Home

**Files:**
- Create: `apps/dashboard/src/screens/CustomerHome.tsx`; modify `app/(app)/b/[brand]/page.tsx` to render it when `brand.selfServe`
- Modify: `apps/dashboard/src/api/schemas.ts` (`servicesReply`, `spendingReply`, `accountBusinessesReply`)
- Test: `apps/dashboard/test/customer-home.test.tsx`

**Interfaces:**
- Produces: `CustomerHome({brandId})` loads `/home`, `/services`, `/spending` and renders: greeting with the person's first name; three tiles (Used against your limit: "Agent work this month" amount until slice 3; Waiting for you: count with link `/b/:id/inbox`; Agents working now: count from `/agents` states running); a "Needs you" list from the existing today cards (`TodayBlock` data, link to review); "Your services" cards (name, plain line, state chip Working / Setting up / Paused, fee period, link "See what is happening" to `/agents`).
- Consumes: Tasks 4 and 5 schemas; existing `homeReply`.

- [ ] **Step 1: Failing tests** (renderToStaticMarkup with sample replies): shows the waiting count and link; one card per service with its state; an empty services list says "No services yet. Order one to begin." with no dead link (until slice 2b, the sentence has no button); stopped brand shows the banner text "You stopped everything".
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement** reusing `HomeBlocks` pieces where they fit (`TodayBlock`). **Step 4: Run.** PASS.
- [ ] **Step 5: Commit** `feat(dashboard): customer home with services`.

### Task 8: Agents in plain words, pause and Stop all

**Files:**
- Create: `apps/dashboard/src/screens/customer-agent-words.ts`, `apps/dashboard/src/screens/CustomerAgents.tsx`
- Modify: `app/(app)/b/[brand]/agents/page.tsx` (customer variant when `selfServe`), `frame/TopBar.tsx` (Stop all button for customers linking `/b/:id/agents#stop`)
- Test: `apps/dashboard/test/customer-agents.test.tsx`

**Interfaces:**
- Produces: `customerAgent(agent: string): {name: string, does: string} | null` mapping: `research` "Market researcher"; `research_merge` "Market researcher"; `questionnaire` "Onboarding assistant"; `facts_rules` "Facts and rules checker"; `brief_choices` and `strategist` "Strategist"; `copywriter` "Copywriter"; `creative_director` "Creative director"; `report_questions`, `report_probe`, `report_explain` "Website checker"; `summary` null (hidden). `CustomerAgents({brandId})` lists each mapped agent with state (Working / Waiting / Idle / Paused by you), "Work this month" (INR), a Pause or Resume button that calls the existing kill-switch routes with a second-factor code (`CodeForm`), a Stop everything dialog with the mockup's wording ("Stops now: all agents… Kept: … Charged: nothing more"), and "What happened recently" from the latest runs.
- Consumes: `GET /agents`, `GET /runs`, kill-switch routes (scope `agent`/`brand`).

- [ ] **Step 1: Failing tests:** mapping hides `summary` and merges the three report agents into one row; a running agent shows Working; a blocked agent shows Paused by you and a Resume button; Stop everything dialog contains the three consequence lines; Pause posts `{scope:'agent', target:'copywriter', code}`.
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement.** **Step 4: Run.** PASS. **Step 5: Commit** `feat(dashboard): agents in plain words with pause and stop everything`.

### Task 9: Spending screen

**Files:**
- Create: `apps/dashboard/src/screens/Spending.tsx`, `app/(app)/b/[brand]/spending/page.tsx`
- Test: `apps/dashboard/test/spending.test.tsx`

**Interfaces:**
- Produces: `Spending({brandId})` loads `/spending` (month switcher: this and the last 5 months) and shows: monthly fee line (period and amount, "paid" only when a fee row exists), "Agent work this month: included in your fee" with the INR total and a per-agent table using `customerAgent` names, and two honest rows "AI tools" and "Ads" reading "Not used yet. These appear when you order AI content or a campaign." No limit bars and no alert settings (slice 3).
- Consumes: Task 5.

- [ ] **Step 1: Failing tests:** per-agent rows in INR, the empty month message, the not-used-yet rows, no row for a `null`-named agent. **Step 2: Run** FAIL. **Step 3: Implement.** **Step 4: Run** PASS.
- [ ] **Step 5: Commit** `feat(dashboard): spending screen`.

### Task 10: Reports and Account screens

**Files:**
- Create: `apps/dashboard/src/screens/Account.tsx`, `app/(app)/b/[brand]/account/page.tsx`
- Modify: `screens/SearchReports.tsx` heading for customers ("Reports": "Website reports")
- Test: `apps/dashboard/test/account.test.tsx`

**Interfaces:**
- Produces: `Account({brandId})` shows: the signed-in person (name, email, second factor on/off), "Your services" with fee and period from `/services`, "People" using the existing users list with invite (reuse `Users.tsx` pieces), "Stopping and your data": Stop everything (links to the Agents stop dialog) and a plain statement that data download and account deletion are requested by writing to support (no dead buttons), "Your businesses" link to `/businesses`. No invoices, payment method or GSTIN until slice 2b.
- Consumes: `/session`, `/services`, `/users`.

- [ ] **Step 1: Failing tests** for the sections above including an empty services state. **Step 2: Run** FAIL. **Step 3: Implement.** **Step 4: Run** PASS. **Step 5: Commit** `feat(dashboard): account screen and customer reports heading`.

### Task 11: Owner screen to add a customer business and give it services

**Files:**
- Create: `apps/dashboard/src/screens/AddCustomer.tsx`, `app/(app)/brands/new/page.tsx`; modify `screens/AllBrands.tsx` (owner "Add a customer business" link)
- Test: `apps/dashboard/test/add-customer.test.tsx`

**Interfaces:**
- Produces: owner-only form: business name, slug (derived, editable), services as checkboxes from the catalogue (`working`), then the existing invite form for the first customer (brand_admin). Calls `POST /brands`, `PUT /brands/:id/services`, `POST /brands/:id/users/invites`. Non-owner sees "Only the platform owner can add a business."
- Consumes: Tasks 2 and 4.

- [ ] **Step 1: Failing tests:** order of calls and payloads; a slug conflict message; non-owner message. **Step 2: Run** FAIL. **Step 3: Implement.** **Step 4: Run** PASS. **Step 5: Commit** `feat(dashboard): owner adds a customer business`.

### Task 12: End-to-end journey, docs, deploy to staging

**Files:**
- Create: `apps/dashboard/e2e/customer-view.spec.ts` (and `control.ts` helpers `makeCustomerBrand`, `giveServices`)
- Modify: `docs/mockups/*.html` and `docs/prd*` per R194: AI video ad is five parts (idea and script; product scenes and supporting visuals; natural voiceover; music, captions and transitions; fully edited ad ready for social channels); `docs/progress.md` (R204 to R208 below)
- Modify: roadmap artifact

**Interfaces:** none new.

- [ ] **Step 1: e2e spec** (desktop and phone): a customer with two businesses signs in, lands on Businesses, opens one, sees Home with its services, opens Agents and Spending, switches business and sees the other business's data only, then Stop everything and Start again with a second-factor code.
- [ ] **Step 2: Run** `pnpm --filter @mkt/dashboard e2e` on the dev server; PASS.
- [ ] **Step 3: Docs.** Rulings: R204 customer is a `brand_admin` of a `self_serve` brand, no new role; R205 services catalogue and bought services written by the owner now, by checkout later; R206 pause and stop use the existing second-factor kill switch; R207 spending shows agent work only, AI tools, ads and limits arrive in slices 3 and 5; R208 the public free check moves to slice 2b with the shop because it shares abuse limits and email capture with it.
- [ ] **Step 4: Full verify:** `pnpm -r typecheck && pnpm -r lint && pnpm -r test` on the dev server. All green.
- [ ] **Step 5: Deploy to staging** (`git archive` to `/opt/mkt/marketing`, build the four images, `ops prepare`, `up -d`, smoke) and report what to click. Commit and push to the PR branch.
