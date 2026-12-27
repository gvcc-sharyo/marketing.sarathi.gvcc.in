-- Up Migration
-- A second AI engine for the website report. Each question is also put to Google Gemini (with Google Search), the
-- same number of times as to Claude. Its answers are kept apart from Claude's and never pooled with them.
-- 1. app.site_report.engines: one entry per second engine (Gemini only, for now) with its model, a one-word status
--    (ok, not_set_up, unavailable, cost_limit), a note in plain words and its own answer rows. `probes` stays Claude
--    only, so every report made before this reads as before; their engines are the empty list. Alters app.site_report
--    (one column with a default): deploy when idle, as 0039 and 0054.
-- 2. The app writes it once with the rest of the result, so it joins the columns mkt_app may update. A ready report
--    still never changes (the trigger of 0039).

alter table app.site_report add column engines jsonb not null default '[]';
grant update (engines) on app.site_report to mkt_app;

-- Down Migration
revoke update (engines) on app.site_report from mkt_app;
alter table app.site_report drop column engines;
