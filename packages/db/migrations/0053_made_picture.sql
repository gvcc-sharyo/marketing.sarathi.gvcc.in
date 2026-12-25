-- Up Migration
-- The picture maker: an approved price for a picture post is made by the platform's own code (no outside tool), so
-- the estimate can now be "made", and it points at the post it made. Making can fail; the reason is kept in plain
-- words so the customer can try again. The spend is charged once per estimate: the ledger entry names the estimate
-- and a second entry for the same one is refused.
alter table app.estimate drop constraint estimate_tool_check;
alter table app.estimate add constraint estimate_tool_check
  check (tool in ('runway', 'canva', 'higgsfield', 'platform'));
alter table app.estimate drop constraint estimate_state_check;
alter table app.estimate add constraint estimate_state_check
  check (state in ('waiting', 'approved', 'declined', 'made'));
alter table app.estimate
  add column content_item_id    uuid,
  add column content_version_id uuid,
  add column made_at            timestamptz,
  add column make_error         text,
  add constraint estimate_make_error_check check (make_error is null or char_length(make_error) <= 300),
  add constraint estimate_content_item_fkey
    foreign key (brand_id, content_item_id) references app.content_item (brand_id, id),
  add constraint estimate_content_version_fkey
    foreign key (brand_id, content_version_id) references app.content_version (brand_id, id),
  add constraint estimate_made_check check (
    (state = 'made') = (made_at is not null and content_item_id is not null and content_version_id is not null)
  );

-- The picture maker's own runs are charged as 'platform'.
alter table app.spend_entry drop constraint spend_entry_check;
alter table app.spend_entry add constraint spend_entry_check check (
  (kind = 'ai' and source in ('canva', 'runway', 'higgsfield', 'platform'))
  or (kind = 'ads' and source in ('meta', 'google', 'linkedin', 'x'))
);
alter table app.spend_entry
  add column estimate_id uuid,
  add constraint spend_entry_estimate_fkey foreign key (brand_id, estimate_id) references app.estimate (brand_id, id);
create unique index spend_entry_one_per_estimate on app.spend_entry (brand_id, estimate_id)
  where estimate_id is not null;

-- Down Migration
-- Refused while a made estimate or a picture maker charge exists (the old checks do not allow them).
drop index app.spend_entry_one_per_estimate;
alter table app.spend_entry drop column estimate_id;
alter table app.spend_entry drop constraint spend_entry_check;
alter table app.spend_entry add constraint spend_entry_check check (
  (kind = 'ai' and source in ('canva', 'runway', 'higgsfield'))
  or (kind = 'ads' and source in ('meta', 'google', 'linkedin', 'x'))
);
alter table app.estimate drop constraint estimate_made_check;
alter table app.estimate
  drop column make_error,
  drop column made_at,
  drop column content_version_id,
  drop column content_item_id;
alter table app.estimate drop constraint estimate_state_check;
alter table app.estimate add constraint estimate_state_check check (state in ('waiting', 'approved', 'declined'));
alter table app.estimate drop constraint estimate_tool_check;
alter table app.estimate add constraint estimate_tool_check check (tool in ('runway', 'canva'));
