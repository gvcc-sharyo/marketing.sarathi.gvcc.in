-- Up Migration
-- A customer either uses GVCC's own account for a platform (nothing to give) or gives their own account's details.
alter table app.account_link add column mode text not null default 'own' check (mode in ('gvcc', 'own'));
alter table app.account_link alter column handle drop not null;
alter table app.account_link add constraint account_link_own_has_handle
  check (mode = 'gvcc' or handle is not null);

-- Down Migration
alter table app.account_link drop constraint account_link_own_has_handle;
delete from app.account_link where handle is null;
alter table app.account_link alter column handle set not null;
alter table app.account_link drop column mode;
