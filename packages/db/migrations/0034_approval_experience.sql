-- Up Migration
-- Milestone 14 (spec 5.6): which kinds one button may approve together, the colours of post pictures, and why the
-- weekly plan last did not run. Brief locks on app.brand and app.approval_setting: deploy when idle (as 0032).

-- Only content kinds can be approved in bulk. A brief, budget, contract or verified fact never can.
alter table app.approval_setting
  add column bulk_kinds text[] not null default array['social_post']::text[]
  check (bulk_kinds <@ array['social_post','article']::text[]);

-- Three colours for the code-made picture; null means the standard colours.
alter table app.brand add column post_colours jsonb;

-- The plain reason the weekly tick last refused to plan; cleared when it plans.
alter table app.brand add column auto_plan_note text;

-- Down Migration
alter table app.brand drop column auto_plan_note;
alter table app.brand drop column post_colours;
alter table app.approval_setting drop column bulk_kinds;
