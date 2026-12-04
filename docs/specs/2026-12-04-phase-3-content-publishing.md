# Phase 3: Content and publishing, design

| | |
|---|---|
| Date | 2026-12-04 (IST) |
| Status | Written on the owner's go-ahead of 2026-12-04 ("start the development work and try to give a functional product"). The owner's two choices of the same day are binding: direct platform routes tested on sandboxes, and one spec per phase followed by building every milestone without stopping. Everything marked **My call** is a default the owner may change. |
| Sources | PRD sections 7.3, 7.4, 8.2, 9, 14 and 15; architecture sections 6, 9, 10 and 18; content guidelines sections 4 to 15; app flow sections 5.5 to 5.8; phase plan section 7 |
| Test brand | Aztek only. No other brand is onboarded in this phase. |

## 1. Intent

The owner wants a functional product before any other brand is touched: Aztek's strategy brief turns, with no hand work, into a weekly plan, finished posts with visuals, checked and ranked, waiting in the inbox in a form that is quick to approve, then scheduled and published (or, until each platform approves the app, held in shadow mode). The owner's routine is one screen and a few taps.

## 2. Goals, non-goals, anti-goals

**Goals**
1. From the approved brief, the platform plans a week of content by itself and produces every item in two or three variants, with a visual, a call to action and tagged links.
2. Every item passes the seven blocking checks and the six quality scores (content guidelines section 14) before the owner sees it. The owner only sees items that passed, or items marked "needs your decision".
3. Approval is fast: a full preview, the winner and its alternatives, one tap to approve, bulk approval for the kinds that allow it.
4. An approved item is scheduled and sent through a safe queue (retry, "unknown" state, reconciliation). Until a channel is live it runs in shadow mode.
5. Every screen is usable on a phone and says in plain words what to do next.

**Non-goals (this phase):** paid ads, landing pages, email, influencer work (P1); leads, replies and pipeline (Phase 4); reports (Phase 5); languages other than English; AI-generated video and AI presenters (the provider seam is built, the providers wait for the owner's tool budget B5 and accounts D7).

**Anti-goals (a failure even if it technically works):** a claim that is not on the verified-facts list reaching the owner as "ready"; any post going out with no approval; a screen the owner has to learn; content that reads as generic or could belong to a competitor; spending the owner's tool money without a ceiling.

## 3. Constraints

- Official platform routes only; Meta, LinkedIn and YouTube approvals (D1 to D4) take weeks and may be refused. Real publishing is switched on per channel when its approval arrives. Until then the channel adapter runs against a recorded stand-in and the brand stays in shadow mode.
- No paid services before the product sells (owner, 2026-11-19). Image work in this phase is therefore built from the brand's own assets and a template renderer, not a paid image model.
- A model never chooses free text that is sent to a platform (architecture 6.5 and 11): the model's output is a structured payload; code assembles what is sent.
- Every claim cites a verified fact. Aztek has four verified facts today (brief, "Facts used"); more come from the owner through the questionnaire (C6). The engine must work with few facts and say so: a thin fact list yields fewer, plainer posts, never invented ones.
- Existing patterns hold: agent definitions with evaluation sets and an owner release, `@mkt/shared` payload schemas, the content version state machine, the outbox, the audit log, the cost ledger, lock order (brand row `for share` first).

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | **Vertical slices (my pick).** Each milestone ends with something the owner can open and use: plan and drafts first, then the inbox experience, then publishing, then search. | Slightly more screen work early; the owner sees a working product after the first milestone. |
| B | Layers first: all agents, then all screens, then publishing. | Nothing usable until late; integration risk piles up at the end. |
| C | Buy a publishing and creative service. | Fastest to real posts, but paid, third-party token holding, and against the owner's rule. |

Approach A, with C ruled out by the owner on 2026-12-04.

## 5. Design

### 5.1 The pieces

```
brief (approved)  ->  weekly plan (code state machine "Agency Head" + planner agent)
                  ->  one job per plan slot: copywriter agent -> 2 or 3 variants
                  ->  visual step: template renderer from brand assets and colours (code), image brief for gaps
                  ->  checks (code first, model where judgement is needed) and six quality scores
                  ->  Creative Director agent picks the winner
                  ->  item awaits approval (the existing state machine) with winner and alternatives
approve           ->  scheduled -> outbox -> channel adapter -> published | publish_unknown -> reconciled
```

### 5.2 Content kinds and payloads (M13)

Two new kinds with versioned payload schemas in `@mkt/shared`: `social_post` (channel, caption, hashtags, one call to action, link with tags, visual reference, cited fact ids, disclosure text) and `article` (title, summary, sections, cited fact ids, call to action; delivered as a draft only, M16). A visual is a stored asset reference plus how it was made (own asset, template, AI), so the approver sees what is real. The payload gains a `compliance_profile_version`.

### 5.3 Weekly plan (M13)

A `content_plan` is one row per brand per week with slots (channel, day, theme from the brief, angle, format, fact ids, call to action). The **Agency Head** is plain code: a state machine that, once the brief is approved and the brand is not stopped, asks the planner agent for next week's plan, creates a slot job for each slot, and escalates anything late. It runs by itself each week (a worker maintenance tick) and has a "Plan the week now" button. The plan respects the brief's channel plan (Aztek today: one post a week each on Instagram and Facebook) and never plans a slot with no verified fact behind it.

### 5.4 The agents (M13 to M16)

| Agent | Kind of step | Notes |
|---|---|---|
| Planner (Agency Head's one model call) | one structured call | Slots from the brief and the verified facts. |
| Copywriter | one structured call | Two or three variants per slot; every claim cites a fact id; voice from the profile and the examples the owner gave (C8). |
| Creative Director | one structured call | Scores the variants on the six criteria and picks the winner; may reject all, which triggers one revision. |
| Compliance and fact checker | code first, then one model call | Code: every cited fact exists and is verified; no forbidden word or competitor name; format complete; disclosure present. Model: whether wording is stronger than the fact, safety, platform policy. |
| Graphic designer | plain code | Renders a branded image from templates, the brand's own assets and colours with headless Chromium (already in the dev image). AI image generation sits behind the same `VisualProvider` interface for later. |
| SEO specialist (M16) | tool loop | Site audit, keyword briefs, weekly tracking. |

Each is an agent definition with an evaluation set (including hostile cases) and goes live only after the owner releases it (AI-3), as in Phases 1 and 2.

### 5.5 Compliance profiles (M13)

A profile table with a version, drafted by the Legal agent (a structured call) from the guidelines and the markets, **approved by the owner as interim legal approver** (a lawyer's sign-off, item F1, replaces it before outside customers). Publishing is blocked when no approved profile exists for the market, channel and content type. **My call:** the owner approves the first Aztek profile in M13 so the shadow period can run.

### 5.6 The owner's experience (M14)

- **Today** (replaces Home's top block): "Waiting for you" first, as a list of cards, each with a thumbnail, one line, the check result ("passed all checks") and **Approve** and **Look closer**. A single **Approve all that passed** button for kinds that allow bulk (setting per kind; never the brief, budgets, facts, contracts).
- **Item review:** the item as it will look on the channel (phone frame), the alternatives as tabs, the facts it relies on with sources, AI-labelled parts marked, and four actions: approve, ask for changes, edit, reject.
- **Calendar:** a week view of planned, in production, waiting, approved, published; drag a slot to another day; a button to stop one slot.
- Plain words throughout; one next action per card; every empty state says what will appear and what causes it; every action has an undo for as long as nothing has been sent.

### 5.7 Publishing (M15)

A connection service holds tokens (never n8n), with connect, refresh and revoke. Approval creates a `scheduled` version and an outbox action in one transaction; the dispatcher confirms the approval's hash, sends with an idempotency key, and records the platform's post id; a timeout becomes `publish_unknown` and is reconciled by looking for the post. Links are tagged by code (PRD 13.3). Each channel has an adapter with two backends: the real platform API and a **recorded stand-in** (used in tests, in the browser suite and while a platform has not approved the app). Shadow mode (already in Settings) holds everything in the inbox and sends nothing.

### 5.8 Search and AI visibility, live-content review (M16)

Audit of the Aztek site, keyword briefs and weekly search and AI-answer tracking; articles reach the Aztek site only as drafts. A live-content review finds a published item whose cited fact changed or was withdrawn, holds the item, tells the owner and records the action (content guidelines section 16).

## 6. Milestones and acceptance

| M | Delivers | Proven by |
|---|---|---|
| **M13 Content engine** | Payload kinds, content plan and the Agency Head, planner, copywriter, creative director, checks and scores, template visuals, compliance profile mechanism, the plan and drafts visible in the dashboard | Unit and stack tests; evaluation sets for the new agents run live and passed; a live run on Aztek produces a week of items that pass or are marked "needs your decision"; browser test |
| **M14 Approval experience** | Today, item review with alternatives and phone frame, calendar, bulk approval, edit-then-recheck | Browser tests on desktop and phone; the owner's click-through |
| **M15 Publishing** | Connection service, outbox dispatch, reconciliation, link tagging, adapters with stand-ins, shadow mode end to end | Failure tests (timeout, duplicate, revoked token); browser test that an approved post reaches the stand-in once |
| **M16 Search and live review** | Site audit, keyword briefs, tracking, article drafts, live-content review | Evaluation sets; live run on aztek.global |

After M16: a shadow period on Aztek (gate 2), then channels go live one by one as the owner's platform approvals arrive (gate 3). Phases 4 and 5 follow in their own specs.

## 7. Decisions on record (my calls unless stated)

| # | Decision |
|---|---|
| P3-1 | (Owner, 2026-12-04) Direct platform routes, tested on sandboxes; real publishing per channel as approvals arrive. |
| P3-2 | (Owner, 2026-12-04) One spec per phase, then build every milestone without stopping. |
| P3-3 | Visuals in this phase come from the brand's own assets and a code template renderer. AI image and video providers wait for B5 and D7 behind a `VisualProvider` seam. Cost: posts look plainer than AI art; gain: free, exact brand colours, no invented imagery. |
| P3-4 | The owner is the interim legal approver for the first compliance profile. Cost if wrong: a lawyer reviews it later (F1). |
| P3-5 | Quality pass marks start at 3 on each criterion and the revision limit is 2; confidence thresholds are set at gate 2 from real results (content guidelines 14.4). |
| P3-6 | Bulk approval is allowed for `social_post` only, until the owner changes it in Approval settings. |
| P3-7 | B3 (daily approval time) is unanswered. Default: the plan produces at most as many items per week as the brief's channel plan (Aztek: two). |
| P3-8 | Facts: the engine plans only slots that a verified fact supports and tells the owner when more facts would unlock more content; it asks for them through the existing questionnaire path. |

## 8. Left to the builder

Table and column names, job classes and their cost ceilings, the template designs (within the brand's colours and the owner's examples), the exact check prompts, and the evaluation cases.
