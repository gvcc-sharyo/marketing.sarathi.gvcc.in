# Milestone 12: Parked Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the four small items parked at the end of milestone 11: closed brands send no reminder emails, the proxy test stops flaking, the onboarding overview stops showing a wrong line and a stale question state during a rewrite, and the docs record it all.

**Architecture:** Three independent, small code changes (core reminder tick, one infra test, one dashboard screen), each with its own test, then one docs task. No migration. No new agent release. Nothing here touches Aztek's data.

**Tech Stack:** TypeScript (core, Vitest with the real Postgres stack in `apps/core/test`), React dashboard (`apps/dashboard`, Vitest + Testing Library), Node test runner for `infra/prod/test/proxy.test.mjs`.

**Spec:** There is no separate spec: the scope is fixed by `docs/progress.md`: "Reminders in closed brands (found 2026-11-29)" and "CI (PR #29)" in the parked list, ruling R25, and "Fix on 2026-11-29: the overdue pop-up". The owner's choice of 2026-11-29 (closed brands raise no pop-up or bar) is the rule being completed for email.

## Global Constraints

- Nothing runs on the laptop. Tests and the browser suite run on the dev server; the server's address stays out of the repo and out of commit messages.
- Plain words in user-facing text. No new copy is needed in this milestone; existing wording stays.
- Reminders are never approvals: the tick still writes only the request's own reminder, overdue and escalation columns (comment above `tick` in `apps/core/src/approvals/requests.ts`).
- Lock order is unchanged: the brand row is taken `for share` first (`shareBrandRow`), and `apps/core/test/lock-order.test.ts` must still pass.
- Times in notes and the progress record are in IST.
- Deploy only when no job and no run is open on production (check as in "Jobs" in `docs/operations.md`), and not while the owner is mid-way through gate 1 without telling them first.

## Review Focus

- A closed brand that still has open requests and settings that say they are due: no email, no counter change, no audit row.
- One tick with a closed brand and an open brand: the open brand is still reminded.
- A brand closed after reminders were already sent: nothing more is sent, and nothing is closed or deleted (the items stay in its inbox).
- The agent-questions read fails during a poll: the overview and "Writing the brief…" stay as they were (no blank, no error banner replacing them).
- The two proxy-test ports are never equal, however the operating system hands out ports.

---

### Task 1: The reminder tick skips closed brands

**Files:**
- Modify: `apps/core/src/approvals/requests.ts` (the `tick` function, inside `withBrand`, just after `shareBrandRow`)
- Test: `apps/core/test/approval-requests.test.ts` (new `it` in the existing tick describe block; reuse its helpers for brands, requests and the fake clock)

**Interfaces:**
- Consumes: `shareBrandRow(client, brandId)`; `app.brand.status` (enum `app.brand_status`, value `'closed'`); `TickResult` (`reminded`, `overdue`, `escalated`, `failedBrands`).
- Produces: no new exports. Behaviour: for a brand whose status is `closed`, `tick` returns zero counts for it and writes nothing.

- [ ] **Step 1: Write the failing test** `it('sends nothing for a closed brand, and still reminds an open one', ...)`. Set up two brands, each with one open request that is past its first-reminder time. Close one with `update app.brand set status = 'closed'` (as `overdue-all.test.ts` does). Run the tick. Assert: `reminded` is 1 (the open brand only); the closed brand's request has `reminders_sent = 0`, `overdue = false`, `escalated_at is null`; exactly one reminder notification exists, addressed for the open brand; the closed brand's request is still open (`closed_at is null`).
- [ ] **Step 2: Run it and see it fail**
  Run: `npx vitest run apps/core/test/approval-requests.test.ts -t "closed brand"` on the dev server.
  Expected: FAIL, the closed brand was reminded (`reminded` is 2).
- [ ] **Step 3: Implement** in `tick`: after `await shareBrandRow(client, brandId)`, read the brand's status (`select status from app.brand where id = $1`) and `return` from the callback when it is `'closed'`. Do it before the `open` query so no row is locked. Update the comment above `tick` to say a closed brand is skipped and why (it publishes nothing; 1,440 emails, 20 to 22 Nov 2026).
- [ ] **Step 4: Run the test, then the lock-order and overdue tests**
  Run: `npx vitest run apps/core/test/approval-requests.test.ts apps/core/test/lock-order.test.ts apps/core/test/overdue-all.test.ts`
  Expected: all PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add apps/core/src/approvals/requests.ts apps/core/test/approval-requests.test.ts
  git commit -m "fix: the reminder tick skips closed brands"
  ```

### Task 2: The two test proxies never share a port

**Files:**
- Modify: `infra/prod/test/proxy.test.mjs` (the `before` hook, around the `ports` line)

**Interfaces:**
- Consumes: the existing `freePort()` (it closes its probe server before returning, so two calls can return the same port).
- Produces: a `distinctPorts()` helper in the same file, `async () => { direct: number, viaCloudflare: number }`, with `direct !== viaCloudflare`.

- [ ] **Step 1: Write the check first** as a `test('the two proxies get different ports', ...)` that reads the `ports` object (hoist it to module scope as `let ports`) and asserts `ports.direct !== ports.viaCloudflare`. Run it: it passes most of the time, which is why the flake was hard to see.
- [ ] **Step 2: Implement** `distinctPorts()`: take `direct` from `freePort()`, then call `freePort()` again until the answer differs from `direct`. Use it in `before` in place of the two direct calls.
- [ ] **Step 3: Run the file ten times in a row** on the dev server (Docker needed).
  Run: `for i in 1 2 3 4 5 6 7 8 9 10; do node --test infra/prod/test/proxy.test.mjs || break; done`
  Expected: ten passes.
- [ ] **Step 4: Commit**
  ```bash
  git add infra/prod/test/proxy.test.mjs
  git commit -m "test: the two proxy test ports always differ"
  ```

### Task 3: The onboarding overview during a rewrite (R25)

**Files:**
- Modify: `apps/dashboard/src/screens/Onboarding.tsx` (`BriefStatus`: the `brief?.needsDecision` callout; `OnboardingScreen`: the agent-questions read and the poll)
- Test: `apps/dashboard/test/onboarding.test.tsx`

**Interfaces:**
- Consumes: `isOpenJob`, `POLL_MS`, `agentQuestionsReply`, `onboardingReply` (`brief.needsDecision`, `briefJob.state`).
- Produces: `OnboardingScreen` reads agent questions again on every poll tick, in place (the previous list stays on screen until the new one arrives, and stays if the read fails).

- [ ] **Step 1: Write two failing tests.**
  `it('does not say the brief needs a decision while a rewrite is running')`: overview with `brief.needsDecision = true` and `briefJob.state = 'running'`. Assert "Writing the brief…" is shown and `BRIEF_REVISED_THRICE` is not.
  `it('shows a question the strategist asks mid-run, without a reload')`: first overview and an empty question list, with a running job; advance fake timers by `POLL_MS`; the second question read returns one unanswered question. Assert the question's text appears and "Writing the brief…" is still shown. Add `it('keeps what is shown when the question read fails during a poll')`: the second read rejects; assert the overview and the earlier question list are unchanged and no new alert appears.
- [ ] **Step 2: Run and see them fail**
  Run: `npx vitest run apps/dashboard/test/onboarding.test.tsx -t "rewrite|mid-run|read fails"`
  Expected: three FAIL.
- [ ] **Step 3: Implement.** In `BriefStatus`, show the `needsDecision` callout only when `!writing`. In `OnboardingScreen`, move the question read into a function called on mount and again inside the existing poll timer (alongside `refresh()`); on a failed poll read, keep the last list and do not set `askedFailed` (only the first read sets it).
- [ ] **Step 4: Run the whole dashboard onboarding file and the typecheck**
  Run: `npx vitest run apps/dashboard/test/onboarding.test.tsx && npm run typecheck`
  Expected: PASS.
- [ ] **Step 5: Run the browser suite** on the dev server (the onboarding journey and the phone test).
  Expected: all PASS as before.
- [ ] **Step 6: Commit**
  ```bash
  git add apps/dashboard/src/screens/Onboarding.tsx apps/dashboard/test/onboarding.test.tsx
  git commit -m "fix: the overview shows no decision line during a rewrite and polls agent questions"
  ```

### Task 4: Docs, record and deploy steps

**Files:**
- Modify: `docs/progress.md` (a "Phase 2, milestone 12" section: what was done, test results, the commit ids; remove the three items from "Parked for later"; leave every other parked item)
- Modify: `docs/operations.md` (the deploy of 2026-11-29 for `8aa0df2`, folded in as the pending note says, and "Production steps at the end of milestone 12")

**Interfaces:**
- Consumes: the three commit ids from Tasks 1 to 3, and CI results.
- Produces: none.

- [ ] **Step 1: Write the progress section** with a table in the style of milestone 11 (item, status, proof). Record the 29 Nov deploy of `8aa0df2` in `operations.md`.
- [ ] **Step 2: Write "Production steps at the end of milestone 12"**: no migration; deploy core (Task 1) and dashboard (Task 3); the worker needs no recreate; check no open job or run first; smoke; then confirm no reminder emails for closed brands arrive at the next tick.
- [ ] **Step 3: Format and check**
  Run: `npx prettier --check docs/progress.md docs/operations.md`
  Expected: clean.
- [ ] **Step 4: Open the PR, wait for CI (verify and e2e), merge, deploy** per the steps above. Then update the roadmap artifact `CyR13ZfHDRqBCqAQDHfxZW` and the M12 memory note.
- [ ] **Step 5: Commit**
  ```bash
  git add docs/progress.md docs/operations.md
  git commit -m "docs: milestone 12 built and deployed"
  ```

---

## Self-review

- **Coverage:** closed-brand reminders (Task 1), proxy flake (Task 2), both R25 minors (Task 3), the pending operations note (Task 4). Everything else stays parked on purpose, including the `pagehide` flush, the lock deadlock, the live `pause_turn` check, A11 (second channel, test 38) and the second platform owner.
- **Types:** `TickResult`, `shareBrandRow`, `isOpenJob`, `POLL_MS` are named as they exist today.
- **Open point for the owner:** if a closed brand is later reopened, its old requests become due again and the tick sends one step per call, never a burst (existing behaviour). Say if you would rather close a brand's open requests when it closes.
- **Not verified:** exact helper names inside the two core and dashboard test files; the implementer reads them first. The R25 "blank" symptom should be reproduced before the Task 3 fix, so the second test pins the real cause.
