# The staging site against the design mockups

Checked 2026-12-17. The design is the mockups in `docs/mockups/` (the owner's "final design"). Each row is one mockup
page and the screen on the staging site that answers it.

- **Aligned**: built and restyled to the mockup (compared by screenshot).
- **Built**: the screen exists and works; its layout has not yet been compared with the mockup page.
- **Missing**: no screen yet.

The shell (side menu, top bar, fonts, colours, buttons, tables, tags) is aligned for every screen.

## The customer's journey (the guided tour, in order)

| # | Mockup | Staging screen | State |
|---|---|---|---|
| 1 | site.html (public website) | `/` for a visitor; sign-in is a dialog on this page | Aligned (compared by screenshot 2026-12-17) |
| 2 | free-check.html (free website check, no account) | `/free-check` (public) | Built (not yet compared by screenshot) |
| 3 | billing.html (create an account) | `/sign-up` (self-serve, behind `SELF_SERVE_SIGN_UP`; staging on) | Built (not yet compared by screenshot) |
| 4 | enrol.html (second step) | `/enrol` | Built (off on staging) |
| 5 | shop.html (choose services) | `/b/x/order` | Aligned by screenshot 2026-12-17. Gaps: Website field (can use `brand.site_url`), customer menu lacks Order a service, Campaigns, Ideas and scripts, Connected accounts; top bar lacks Help and bell |
| 6 | campaign-setup.html | `/b/x/order/platforms` | Aligned by screenshot 2026-12-17. Gaps: Organic/Paid options show only once a platform is ticked (mockup always shows them); no YouTube posts option under Google |
| 7 | content-source.html | `/b/x/order/content` | Aligned by screenshot 2026-12-17. Gaps: uploads are on the Content page (a button, not a drop zone and file list here); no month estimate table; limit boxes lack the ₹ sign |
| 8 | checkout.html | `/b/x/order/pay` (Razorpay test mode; a stand-in button on a staging address with no keys) | Aligned by screenshot 2026-12-17. Gap: renewal line has no start date (mockup: "From 16 Jan") |
| 9 | welcome.html (payment confirmed) | `/b/x/order/welcome?order=…` | Compared by wording only: not seen on screen, because that needs a real test payment. Gaps: no Download invoice, no "receipt emailed" line, CTA now says Start the questionnaire and opens the customer questionnaire |
| 10 | customer-questionnaire.html | `/b/x/order/questionnaire` (self-serve customer, after payment; the owner-run one stays at `/b/x/onboarding/questionnaire`) | Built, not yet seen on staging (needs a paid order). Gaps: parts 6 (connect accounts) and 7 (your content) are not parts yet; no "suggested from your site" until research runs for a self-serve business |
| 11 | c-connect.html (connect accounts) | `/b/x/accounts` (menu: Connected accounts) | Built 2026-12-17: records the customer's account details per bought platform (no sign-in to the platforms: posting stays by hand). Gaps: Search Console and Analytics show Coming later; not yet seen on staging |
| 12 | c-content.html | `/b/x/content`, `/b/x/photos` | Built |
| 13 | starting.html (agents starting) | `/b/x/order/starting` (real service states) | Compared by wording only. Gaps: heading "Your services are being set up" (mockup: Your agents are starting), no per-agent steps list, button Go to Home (mockup: Go to My services), no "Done for today" link |
| 14 | sign-in.html | `/sign-in` | Aligned |
| 15 | sign-in-verify.html | `/sign-in/verify` | Built (off on staging) |
| 16 | customer-home.html | `/b/x` for a customer | Aligned |
| 17 | activity.html (Agents) | `/b/x/agents` for a customer | Aligned (22 roles) |
| 18 | c-approvals.html | `/b/x/inbox` | Built |
| 19 | c-post.html | `/b/x/inbox/[item]` | Built |
| 20 | c-calendar.html | `/b/x/calendar` | Built |
| 21 | c-campaigns.html | none | Missing |
| 22 | c-ideas.html | none | Missing |
| 23 | spending.html | `/b/x/spending` | Aligned |
| 24 | c-reports.html | `/b/x/search` | Built |
| 25 | search-report.html | `/b/x/search/[report]` | Built |
| 26 | monthly-report.html | none | Missing |
| 27 | c-account.html | `/b/x/account` | Built (renewal and invoices missing) |
| – | c-businesses.html | `/businesses` | Built |
| – | c-topup.html, refunds.html | none | Missing |

## Staff screens (platform owner, brand admin, approver)

| Mockup | Staging screen | State |
|---|---|---|
| brands.html | `/brands` | Aligned |
| home.html | `/b/x` | Built |
| inbox.html, item.html | `/b/x/inbox`, `/b/x/inbox/[item]` | Built |
| calendar.html | `/b/x/calendar` | Built |
| agents.html, run.html, dead-letters.html | `/b/x/agents`, `/runs/[run]`, `/agents/dead-letters` | Aligned (roster), runs and dead letters Built |
| alerts.html | `/alerts` | Built |
| visibility.html | `/b/x/search` | Built (history of AI answers missing) |
| onboarding.html | `/b/x/onboarding` and its six steps | Built |
| check-website.html | `/check-website` | Built |
| settings.html, users.html, approvals-settings.html, safety.html, audit.html | `/b/x/settings` and its four sub-screens | Built |
| profile.html, rules.html | onboarding profile and facts-rules screens | Built |
| connections.html, answers.html, domains.html, budgets.html, data.html | none | Missing |
| campaigns.html, leads.html, lead.html, replies.html, reports.html, partner.html, actions.html | none | Missing |
| invite.html, recover.html | `/invite/[token]`, `/recover`, `/reset-password` | Built |

## The platform owner's back office

admin-home, admin-customers, admin-customer, admin-payments, admin-coupons, admin-prices, admin-health,
admin-settings: **Missing** (all eight).

## Not product screens

index.html, start.html, journey.html, flow.html, design.html, ux-notes.html: the mockup set's own guides.


- 2026-12-17: order screens compared on staging with a seeded paid order. Questionnaire part 6 (Connect accounts) built (R225). Still open from that comparison: questionnaire part 7 (Your content), paid amount and parts count under the progress bar, Download invoice, starting screen buttons and spending limits, a Not in your plan row for platforms not bought.
