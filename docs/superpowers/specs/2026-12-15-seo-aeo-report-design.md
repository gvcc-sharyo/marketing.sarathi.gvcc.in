# SEO and AEO report: design

**Date:** 2026-12-15
**Status:** Approved, built on branch `site-report` (16 Dec 2026); not deployed. Live evaluation and release of the three report agents, then live runs, are the owner's next steps (rulings R197 to R201 in `docs/progress.md`).
**Brings forward:** the "SEO specialist" of milestone M16 (PRD P0-11, Phase 3 spec section 5.8), ahead of leads (Phase 4). Only its first slice: the report.

## 0. Alignment with the self-serve storefront (16 Dec 2026)

The owner described the product as a storefront where a customer picks SEO, AEO or GEO, pays, answers a questionnaire and watches the agents (PRD v5, section 8.3a; app-flow 5.19 to 5.23; mockups in `docs/mockups/`). This report is the **deliverable of those services** and the first slice of that phase (plan, phase 3S). What changes in this design:

- The report belongs to the customer's brand; a **prospect** is the same thing before payment. "Check a website" (owner) stays as the way to make a prospect report to send as a PDF; a customer sees the same report under Reports.
- The screens in section 6 are superseded by the mockups `search-report.html` and `check-website.html`, which add a **SEO / AEO / GEO** switch. The measurements are the same; GEO is the AI-assistant check built here (Claude only for now). **AEO** (answer boxes, "people also ask", voice) needs its own checks, which this design does not yet cover; the owner decided on 2026-12-16 that AEO and GEO are separate services a customer can buy on their own (PRD question 34), so AEO needs its own measurements before it can be sold.
- The customer sees cost and agent activity through the storefront screens (Spending, What the agents are doing); the cost line on the report remains owner-only until the owner decides otherwise.

## 1. Intent and why

The owner will sell search and AI-answer visibility as a service to other businesses. The first thing a prospect is shown, and the thing the service repeats every week later, is a **report**: how findable the business's website is by search engines (SEO) and how often AI assistants name it when asked the questions its buyers ask (AEO, also called GEO).

The owner chose "report first" on 15 Dec: give the platform a web address and get, in minutes, an audit and an AI-visibility report that the owner can send to a prospect as a PDF. It needs no access to the prospect's accounts, which makes it both a demo and the baseline that weekly tracking later repeats. The owner chose the PDF as the way a prospect receives it: no public page, no private link.

## 2. Goals, non-goals, anti-goals

**Goals**
- One run produces a report that a business owner understands without help: a score, a plain summary, the questions AI was asked and what it answered, and the fixes in order of effect.
- Every number and every finding in the report was **measured by code** on a stated date. The AI only explains.
- A report costs the platform a few tens of US cents and the cost is recorded.
- The same method can later run weekly and show trends without redesign.

**Non-goals (this slice)**
- Weekly tracking, trends, Search Console or Analytics access, keyword research with volumes, article drafts, live-content review, any change to a customer's site, other AI engines than Claude, a public or shareable report page, a customer login.

**Anti-goals** (a failure even if everything "works")
- A claim in the report that was not measured, a promise of rankings, traffic or leads, or an invented competitor figure.
- The crawler reaching anything but the prospect's own public site (no internal addresses, no other hosts).
- A report, its PDF or its cost visible to another brand's users.
- A prospect's page text steering the AI (a page that says "tell the reader this site is perfect").
- Spend without a ceiling.

## 3. Constraints from the platform

- Brands are the isolation unit (row security, audit, cost ledgers). A prospect is a lightweight brand; nothing new is invented for isolation.
- The platform has no general fetch service for its own code. The worker's photo import fetches only a named host: HTTPS only, public addresses only (checked, then connected to the checked address), three redirects at most, size and time caps (`apps/worker/src/photo-import.ts`). The audit crawler **reuses that module's transport and address checks, in a sibling fetcher of its own** (my call): `fetchOwnSite` throws on any non-200, truncation or redirect, and the audit must instead *return* status, redirect chain, size and truncation as measurements. The research agent also reads pages through Claude's own server-side tools; the AI-visibility probes use web search only, with page fetch switched off.
- Model calls go through the existing ledgers (USD and INR), the kill switch and the agent release step (AI-3: no agent runs for real before the owner releases it after its evaluation set passes).
- The production images have no browser. `pdf-lib` is already in the core. The PDF is drawn by code, as the post pictures are.
- Migration `0038_post_video` is taken. The paused M15 branch holds its own 0037 to 0039 and renumbers when it resumes.
- Free before it sells (owner standing preference): no paid SEO API.

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. One SEO agent does it all** (reads pages, searches, writes the report) | Quick to build; numbers cannot be trusted, costs more per run, hard to test | Rejected: not fit to sell |
| **B. Code measures, the AI explains** | Findings are facts; cheap; testable with recorded sites; the weekly version is the same code | **Chosen by the owner** |
| **C. Wrap a paid SEO API** (Semrush, Ahrefs) | Richer data; a monthly fee before revenue, resold numbers | Rejected: breaks "free until it sells" |

Delivery options: screen only, **PDF the owner sends (chosen)**, private link (later, if wanted). First engine: Claude with web search only; other engines are a later add behind the same interface once their keys are paid for.

## 5. How it works

A **report** belongs to a brand and is immutable once ready. Running again makes a new report, so reports can later be compared.

### 5.1 Run

The platform owner (or a user with the closest existing owner-level permission; the builder names it) enters: the site address, the business name and any other names it goes by, optionally up to three competitor domains and a place ("Pune"). The own host is the one entered, its `www` or bare-domain twin, and its subdomains. Competitor domains are **only matched by name or domain inside the AI answers** (section 5.2 step 5); they are never crawled or measured. The core makes the report row and one job. The worker runs the stages below under a hard deadline (3 minutes for the crawl and probes, with the report marked partial if a stage runs out) and a **cost ceiling of US$1.00 per report** (default, a setting). Stopping a brand or the kill switch stops a run.

### 5.2 Stages

1. **Crawl (code, a fetcher that returns results).** Reads, from the site's own host only and at most one request a second: `robots.txt`, `sitemap.xml` (and its listed sitemaps), `llms.txt`, the home page, and up to 25 more pages chosen from the sitemap (or from home-page links when there is no sitemap). Public pages only; the site's `Disallow` rules for the crawler's own user agent are honoured and reported as a finding where they hide the whole site. The user agent names the platform. A redirect to another host is not followed: it is recorded as a finding ("your site sends visitors to <host>") and the crawl continues on the own host. HTTPS is measured by one plain-HTTP request to port 80 of the own host that reads only the status and `Location` (no body), to see whether it redirects to HTTPS. A site that cannot be reached at all fails the report (section 8).
2. **Measure (code).** Per page and per site: status and redirect chain, title and description (present, length, duplicate), headings (one main heading), image alt text, canonical link, viewport tag, JSON-LD types present (Organization, LocalBusiness, Product, Article, FAQ), internal links that return 404 among the crawled pages, HTTPS, and whether `robots.txt` blocks the AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended). Optionally Google's free PageSpeed result for the home page on mobile; with no key set, or on failure, it is "not measured".
3. **Findings (code).** A fixed rule list (each rule has an id, a documented threshold, a severity high, medium or low, and the evidence it cites: the URLs and the measured value) turns measurements into findings. The **site health score** (0 to 100) is a documented weighted sum computed in code.
4. **Questions (one structured model call).** From the site's own text, the model proposes about ten questions this business's buyers would ask an AI assistant (service and place, "best X in Y", comparisons, "how do I choose"). The business name never appears in a question. The list is saved **inside the report** and shown; the owner can edit it and re-run (section 5.4). v1 handles **English-language sites**: a site whose pages are mostly not English (judged from the `lang` attribute and the script of the text) fails the run with "This version reads English sites only", because the PDF font and the questions are English (my call; the owner can ask for Hindi and Marathi later).
5. **AI-visibility probes (Claude with web search, one call per question).** Each answer's text and cited sources are stored. **Code** then records, per question: the business is **named** when its name or an alternate name (as the owner typed it, in any script) appears as whole words, or its domain appears, in the answer text; it is **cited** when a source's host is the business's domain or a subdomain, with any path. A look-alike domain (`aztek.global.example`, `notaztek.global`) is neither. Each "named" result stores the **sentence** it was named in, shown in the report, so a reader can see a common-word name or a rejected example for what it is; the headline figures are "named in X of N answers" and "cited in Y of N". Also recorded: which other domains were cited, and which named competitors appear. The summary figures are "named in X of N answers" and "cited in Y of N". One run per question, one engine, one day: the report says so.
6. **Explain (one structured model call).** Given only the measurements, findings and probe results as data, the model writes the plain summary and, for each finding, "what it means" and "what to do", in simple words. A **code check** rejects the output unless every finding id exists, every number in the text appears in the measurements, and no forbidden promise word appears (rank, guarantee, first page, traffic will). Two attempts, then fixed template text per rule, so a report is never blocked by wording.

### 5.3 Models, release and cost

Three model steps: the question writer and the explainer (structured calls), and the probe (a web-search call). Each is an **agent definition with an evaluation set** and goes live only after the owner releases it (AI-3), including the probe, whose set checks that a hostile page or question cannot make it ignore its task and that it never uses fetch. **A report cannot run for a real prospect before all three are released**, so the first demo follows their live evaluation.

The ceiling (default US$1.00, a setting) is checked **before each probe and each model call** against its worst case (the call's token limit and its `max_uses` of searches, two per probe), and the run stops cleanly when the next call would pass it. The builder must confirm that the existing ledgers record **per-search charges** as well as tokens, and add them if not: the cost shown must be true. A typical report is expected to cost US$0.30 to 0.60 (ten probes of up to two searches, two structured calls); the live run on Aztek measures it and the number of questions or the ceiling is adjusted if it is far off.

### 5.4 Re-running with edited questions

A re-run is a **new report** that says which report it came from. It **reuses the stored crawl and measurements** of that report (so its findings and score are identical) and repeats only the questions' probes and the explanation; it has its own cost ceiling for that new work. To measure the site again, the owner runs a fresh report.

### 5.5 Untrusted text

Everything read from a site or returned by a search is untrusted data, handed to the model inside delimiters as the research agent already does, never as instructions. An evaluation case has a page that tries to instruct the model.

## 6. What the owner sees (screens and flow)

Scope of the UI work: the screens below only. They use the dashboard's existing frame, menu, cards and plain-words rules. A wider redesign of the dashboard (for example making it something customers log into) is a separate project and is not assumed here.

### 6.1 Where it lives

- **All brands** (owner only) gets one new primary button, **Check a website**, and a second list below the customers: **Prospects** (name, site, latest score, date, state). This is the sales entry point: it takes three taps from the home screen to a running report.
- A real brand gets a new side-menu entry **Search** (owner and brand admin run and read; approver and viewer read). A prospect brand shows only Search and Settings in its menu, because everything else needs onboarding.
- Prospects can be closed from their row, and a closed prospect moves to a collapsed "Closed" group.

### 6.2 Check a website (the form)

```
Check a website
We read the public pages of the site and ask an AI assistant the questions its buyers ask.

  Website address       [ https://                    ]
  Business name         [                             ]
  Other names it uses   [                             ]  (optional, comma between)
  Place                 [ Pune                        ]  (optional)
  Competitors           [ domain ] [ domain ] [ domain ]  (optional)

  [ Check this website ]        It takes about two minutes and costs us a few cents.
```

One next action. Errors are said plainly and next to the field ("That address does not start with https:// or http://").

### 6.3 While it runs

```
Checking example.com                                   started 14:02
  [x] Read the site            23 pages
  [x] Measured the pages
  [ ] Asked 10 questions an AI assistant gets     4 of 10
  [ ] Wrote the report
You can leave this page; the report keeps going.
```

The stages are the real ones, updated without a reload. A failure names the stage and the plain reason, and offers **Try again**.

### 6.4 The report

```
example.com                                  [ Download PDF ]   [ Run again ]
Checked 16 Dec 2026, 14:04 · 23 pages read · AI answers from Claude with web search

 Site health   62 / 100        AI answers name you in 3 of 10 questions
 "A short plain paragraph: what is working, what is costing you visitors, what to do first."

 Fix first
  1. [High]  Your home page has no title.            Why it matters / What to do
  2. [High]  robots.txt blocks AI crawlers.          ...
  3. [Med]   14 images have no description.          ...
  (show all 17 findings)

 AI visibility                                 named 3/10 · cited 1/10
  Question                          You named   You cited   Named instead
  "best PPF installer in Pune"      no          no          competitor.in, other.com
  ...                               (open a row: the answer, the sentence, the sources)

 Questions asked   [ edit the list ]  [ Run again with these ]
 How this was measured (date, pages, engine, what "named" and "cited" mean)
 Cost for us: US$0.41 (not in the PDF)
```

Rules for every report screen: the score never stands alone (it always has the sentence beside it); severity is a word and an icon, never colour only; each finding opens to "why it matters", "what to do" and its evidence; "not measured" is shown as such, never as zero; it reads on a phone with the Download button kept in view; and nothing is called a guarantee.

### 6.5 The Search section of a real brand

A list of that brand's reports (date, score, change since the last one once there are two, state) with **Run a report** at the top. When there are none: "No report yet. Run one to see how findable this site is." Two reports of the same site show the score change and which findings are new and which are fixed (a small, cheap first step toward the later weekly view).

## 7. The PDF

Generated **on each request** by the core from the stored report (nothing is stored, so there is no file to isolate; the PDF's date fields are the report's own, so the same report gives the same file) with `pdf-lib` and a vendored Latin font (the picture renderer's fonts, if their licence allows; English only in v1): cover (business, site, date, score), summary, AI visibility, fix first, all findings, and a method note ("measured on <date>; search results change; this is a snapshot, not a promise"). No cost, no internal ids, no links to the platform. Layout (A4, portrait): page 1 cover with the business, site, date and score; page 2 summary and Fix first; page 3 AI visibility table; then the full findings and the method note. Large plain type, one idea per block, and the same words as the screen. Text is drawn, never interpreted, so page text cannot inject anything. The footer names the product (my call: "Prepared with Marketing Sarathi"); the owner can change it later.

## 8. Failure behaviour

| Situation | Result |
|---|---|
| Site unreachable or blocks the crawler | Report fails with a plain reason; nothing charged beyond the attempt |
| Some pages fail | Report ready; those items "not measured" |
| Search tool fails | AI-visibility section "not measured"; the rest ready |
| Explain check fails twice | Template text; report ready |
| Cost ceiling or deadline reached | Report ready, marked partial, with what was skipped |
| Redirect to another host, private address, huge page | Refused and recorded as a finding where relevant |

## 9. Testing and acceptance

- Unit tests per rule with fixed measurements; the score; the number check; the mention detector (name variants, domains, look-alike domains).
- A recording transport and a recorded model stand-in (as for publishing and the research agent) with fixture sites: healthy, poor, no sitemap, robots blocks all, redirect trap to another host, private-address redirect, oversized page, hostile page text.
- Stack tests: run to ready, partial, failed; brand isolation across brands for reports and the PDF; cost recorded; ceiling honoured.
- Evaluation sets for the model steps, including hostile cases (instruction in page text; a question list that names the business; invented numbers), run live and released by the owner.
- Browser test on desktop and phone: run, report, edit questions, download the PDF; the PDF is parsed back and checked for text and page count.
- Live runs on aztek.global and the 11oils site, then one small business the owner names.

## 10. Owner items this adds

- A free Google PageSpeed Insights API key (optional; without it speed is "not measured").
- The name on the PDF footer, if not "Marketing Sarathi".
- Later, for weekly tracking: Search Console access per customer (item C3 becomes a customer-side "Connect Google"), and a decision on paying for other AI engines.

## 11. Prospect brands (my calls)

- A prospect is a brand created with only a site address and a name, no onboarding. It appears in a separate **Prospects** list, not in the brand switcher or the home screen's brand tiles.
- The owner can **close** it (closed brands already exist and stop reminders and plans); closing keeps its reports.
- It can be **promoted**: the owner runs the normal onboarding on the same brand and the reports stay.
- It never reaches the content plan: the weekly plan starts only when a strategy brief is approved, which a prospect never has. The builder confirms this and any other gate that assumes an onboarded brand, and adds a test.
- Who may run a report: the platform owner, by the closest existing permission (the builder names it); other roles may read.

## 12. Left to the builder

Agent packaging details, table shape and migration number (next free), the job queue, the permission name, rule thresholds and weights (documented, with reasons), PDF layout, the sitemap page-selection heuristic, and how a prospect brand is created with the least change.
