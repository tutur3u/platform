-- What a guardian and staff read about one invoice, and when it is a receipt.
-- Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a77b0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam(p_link integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(p_link)
$$;
create function pg_temp.staff(p_link integer, p_invoice integer) returns jsonb language sql stable as $$
  select private.staff_parent_portal_invoice('easy', pg_temp.pid(10), pg_temp.fam(p_link), pg_temp.pid(p_invoice))
$$;
create function pg_temp.publish(p_link integer, p_invoice integer, p_digest text default null) returns integer language sql volatile as $$
  select private.staff_parent_portal_publish('easy', pg_temp.pid(10), pg_temp.fam(p_link), pg_temp.pid(1),
    (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', p.kind, 'id', p.source_id,
      'digest', p.digest, 'detailsDigest', p_digest)))
     from private.staff_parent_portal_preview('easy', pg_temp.pid(10), pg_temp.fam(p_link)) p
     where p.source_id = pg_temp.pid(p_invoice)))
$$;
create function pg_temp.release(p_invoice integer) returns uuid language sql stable as $$
  select id from private.parent_portal_releases where invoice_id = pg_temp.pid(p_invoice)
$$;
create function pg_temp.invoice(p_parent integer, p_link integer, p_invoice integer)
returns jsonb language sql stable as $$
  select private.read_partner_parent_invoice('easy', pg_temp.pid(p_parent), pg_temp.fam(p_link),
    pg_temp.release(p_invoice))
$$;

create function pg_temp.share(p_link integer, p_invoice integer) returns integer language sql volatile as $$
  select pg_temp.publish(p_link, p_invoice, pg_temp.staff(p_link, p_invoice) ->> 'digest')
$$;
create function pg_temp.state(p_invoice integer) returns text language sql stable as $$
  select private.staff_parent_portal_shared_copies('easy', pg_temp.pid(10), pg_temp.fam(31), true, true)
    #>> array[pg_temp.release(p_invoice)::text, 'details']
$$;

select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r)
cross join (values ('private.read_partner_parent_invoice(text,uuid,uuid,uuid)'),
  ('private.staff_parent_portal_invoice(text,uuid,uuid,uuid)'),
  ('private.parent_portal_invoice_details(uuid)')) fns(f);
select ok(not has_table_privilege(r::name, 'private.parent_portal_invoice_copies', 'select'),
  r || ' cannot read shared details directly')
from (values ('anon'), ('authenticated'), ('service_role')) roles(r);
select ok(not has_function_privilege('service_role',
  'private.parent_portal_invoice_details(uuid)', 'execute'), 'unchecked details are internal');

-- Staff 1; parent 2 with student 4; parent 3 with student 5.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 5) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 5) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
values (pg_temp.pid(10), 'Notices tenant', pg_temp.pid(1), false, false);
insert into public.workspace_users (id, ws_id, display_name)
values (pg_temp.pid(11), pg_temp.pid(10), 'Sam'), (pg_temp.pid(12), pg_temp.pid(10), 'Lee');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(4), pg_temp.pid(11)), (pg_temp.pid(10), pg_temp.pid(5), pg_temp.pid(12))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.pid(31), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(4), pg_temp.pid(11), 'active', now()),
  (pg_temp.pid(32), pg_temp.pid(10), pg_temp.pid(3), pg_temp.pid(5), pg_temp.pid(12), 'active', now()),
  (pg_temp.pid(33), pg_temp.pid(10), pg_temp.pid(3), pg_temp.pid(4), pg_temp.pid(11), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.pid(10), true)
on conflict (partner) do update set ws_id = excluded.ws_id, enabled = true;
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid(50), pg_temp.pid(10), 'English A2', true, false),
  (pg_temp.pid(51), pg_temp.pid(10), 'SECRET guest group', true, true),
  (pg_temp.pid(52), pg_temp.pid(10), 'SECRET unpublished group', false, false),
  (pg_temp.pid(53), pg_temp.pid(10), 'Ended class', true, false);
update public.workspace_user_groups set archived = true where id = pg_temp.pid(53);
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.pid(50), pg_temp.pid(11), 'STUDENT'), (pg_temp.pid(50), pg_temp.pid(12), 'STUDENT');
insert into public.workspace_configs (id, ws_id, value) values
  ('BRAND_NAME', pg_temp.pid(10), 'EASY'), ('BRAND_LOCATION', pg_temp.pid(10), '1 Sample Street')
on conflict (ws_id, id) do update set value = excluded.value;
insert into private.workspace_wallets (id, ws_id, name, currency)
values (pg_temp.pid(60), pg_temp.pid(10), 'SECRET wallet', 'VND');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.pid(61), pg_temp.pid(10), 'SECRET category', false);
insert into private.inventory_units (id, ws_id, name) values (pg_temp.pid(65), pg_temp.pid(10), 'month');
insert into private.inventory_warehouses (id, ws_id, name)
values (pg_temp.pid(66), pg_temp.pid(10), 'SECRET warehouse');
insert into public.finance_invoices (id, ws_id, wallet_id, category_id, customer_id, price, total_diff,
  paid_amount, note, notice, created_at, completed_at, subscription_months)
values
  (pg_temp.pid(62), pg_temp.pid(10), pg_temp.pid(60), pg_temp.pid(61), pg_temp.pid(11), 1450000.5, -0.5,
   1450000, 'SECRET note', 'December tuition', '2026-12-01 09:00+07', '2026-12-02 09:00+07',
   array['2027-01-01', '2026-12-01']::date[]),
  (pg_temp.pid(63), pg_temp.pid(10), pg_temp.pid(60), pg_temp.pid(61), pg_temp.pid(11), 200000, 0,
   50000, null, ' ', '2026-12-01 09:00+07', '2026-12-02 09:00+07', null),
  (pg_temp.pid(64), pg_temp.pid(10), pg_temp.pid(60), pg_temp.pid(61), pg_temp.pid(12), 1, 0,
   1, null, 'Another family', '2026-12-01 09:00+07', null, null);
insert into public.finance_invoice_products
  (invoice_id, unit_id, warehouse_id, product_name, product_unit, warehouse, amount, price)
values
  (pg_temp.pid(62), pg_temp.pid(65), pg_temp.pid(66), 'Tuition', 'month', 'SECRET warehouse', 2, 700000.25),
  (pg_temp.pid(62), pg_temp.pid(65), pg_temp.pid(66), 'Workbook', '', 'SECRET warehouse', 1, 100000);
insert into public.finance_invoice_user_groups (invoice_id, user_group_id)
select pg_temp.pid(62), pg_temp.pid(g) from (values (50), (51), (52), (53)) groups(g);

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(l), pg_temp.pid(1)),
  null, 'staff verify a family') from (values (31), (32), (33)) links(l);
select is(private.read_partner_parent_invoice('easy', pg_temp.pid(2), pg_temp.fam(31), pg_temp.pid(62)) -> 'invoice',
  'null'::jsonb, 'an invoice that was never shared cannot be read');
select is(pg_temp.share(31, 62) + pg_temp.share(31, 63) + pg_temp.publish(32, 64), 3, 'three invoices are shared');

select is((pg_temp.invoice(2, 31, 62) -> 'invoice') - 'id' - 'publishedAt', jsonb_build_object(
  'amount', '1450000', 'paidAmount', '1450000', 'currency', 'VND', 'reference', pg_temp.pid(62),
  'description', 'December tuition', 'issuedAt', '2026-12-01T02:00:00+00:00', 'paidAt', '2026-12-02T02:00:00+00:00',
  'months', '["2026-12-01", "2027-01-01"]'::jsonb, 'classes', '["Ended class", "English A2"]'::jsonb,
  'lines', '[{"name":"Tuition","unit":"month","quantity":"2","price":"700000.25","total":"1400000.5"},
    {"name":"Workbook","unit":null,"quantity":"1","price":"100000","total":"100000"}]'::jsonb,
  'discount', '50000', 'rounding', '-0.5',
  'center', '{"name":"EASY","address":"1 Sample Street","phone":null}'::jsonb),
  'a paid invoice says what it is for, adds up, and is a receipt');
select ok(pg_temp.invoice(2, 31, 62)::text not like '%SECRET%',
  'the internal note, wallet, category, warehouse, guest and unpublished groups are left out');
select is(pg_temp.invoice(2, 31, 63) #> '{invoice,paidAt}', 'null'::jsonb, 'a part payment is not a receipt');
select is(pg_temp.invoice(2, 31, 63) #> '{invoice,description}', 'null'::jsonb, 'a blank description is empty');
select is(pg_temp.invoice(2, 31, 63) #> '{invoice,lines}', '[]'::jsonb, 'an invoice may have no lines');

select is(pg_temp.invoice(3, 31, 62), '{"child":null}'::jsonb, 'another parent reads nothing');
select is(pg_temp.invoice(2, 31, 64) -> 'invoice', 'null'::jsonb, 'nor does this one read theirs');
select is(pg_temp.invoice(3, 33, 62) -> 'invoice', 'null'::jsonb, 'nor does the child''s other parent');
select is(private.read_partner_parent_invoice('easy', pg_temp.pid(2), pg_temp.fam(31), pg_temp.pid(62)) -> 'invoice',
  'null'::jsonb, 'an invoice is found by what was shared, not by its own ID');
select is(private.read_partner_parent_invoice('easy', pg_temp.pid(2), null, null), '{"child":null}'::jsonb,
  'both IDs are needed');

select is(pg_temp.staff(31, 62) -> 'shared',
  (pg_temp.invoice(2, 31, 62) -> 'invoice') - 'id' - 'publishedAt' - 'amount' - 'paidAmount' - 'currency',
  'staff see exactly what the family reads');
select is(pg_temp.staff(31, 62) -> 'current', pg_temp.staff(31, 62) -> 'shared', 'and what sharing again would send');
select throws_ok(format('select private.staff_parent_portal_invoice(''easy'', %L, %L, %L)',
  pg_temp.pid(10), pg_temp.fam(31), pg_temp.pid(64)), 'P0002', null, 'and only for this family''s child');
select throws_ok(format('select private.staff_parent_portal_invoice(''easy'', %L, %L, %L)',
  pg_temp.pid(99), pg_temp.fam(31), pg_temp.pid(62)), 'P0002', null, 'and only in their own workspace');
select is(pg_temp.invoice(3, 32, 64) #> '{invoice,description}', 'null'::jsonb,
  'an invoice shared without its details shows none');
select is(pg_temp.staff(32, 64) #>> '{current,description}', 'Another family', 'staff see what they left out');

-- Edits stay with staff until the invoice is shared again.
select is(pg_temp.state(62), 'current', 'the family has the current details');
reset role;
update public.finance_invoices set notice = 'Edited description' where id = pg_temp.pid(62);
set local role service_role;
select is(pg_temp.invoice(2, 31, 62) #>> '{invoice,description}', 'December tuition', 'the family keeps the shared copy');
select is(pg_temp.state(62), 'edited', 'staff are told it changed');
select throws_ok($$select pg_temp.publish(31, 62, repeat('0', 64))$$, '40001', null,
  'details staff did not see are refused');
select is(pg_temp.publish(31, 62), 0, 'an item sent without details changes nothing');
select is(pg_temp.share(31, 62), 1, 'the details are shared again');
select is(pg_temp.invoice(2, 31, 62) #>> '{invoice,description}', 'Edited description', 'and the family reads them');
select is(pg_temp.share(31, 62), 0, 'unchanged details are not sent twice');

reset role;
update public.finance_invoices set paid_amount = 0 where id = pg_temp.pid(62);
set local role service_role;
select is(pg_temp.invoice(2, 31, 62) -> 'invoice', 'null'::jsonb, 'a changed invoice is hidden until shared again');
select lives_ok(format('select private.staff_parent_portal_revoke_release(''easy'', %L, %L, %L, %L)',
  pg_temp.pid(10), pg_temp.fam(31), pg_temp.release(63), pg_temp.pid(1)), 'staff withdraw the other');
select is(pg_temp.invoice(2, 31, 63) -> 'invoice', 'null'::jsonb, 'and it cannot be opened');
reset role;
select is((select count(*) from private.parent_portal_invoice_copies where release_id = pg_temp.release(63)), 0::bigint,
  'its copy is deleted');
select * from finish();
rollback;
