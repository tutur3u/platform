begin;
set local plpgsql.check_asserts = on;

create extension if not exists pgtap with schema extensions;
select plan(4);

select ok(
  has_function_privilege('service_role', 'private.wiki_put_page'::regproc, 'execute')
    and has_function_privilege('service_role', 'private.wiki_move_page'::regproc, 'execute'),
  'service role can still execute both Wiki functions'
);
select ok(
  not exists (
    select 1 from unnest(array['anon', 'authenticated', 'authenticator']) as role_name
    cross join unnest(array['private.wiki_put_page', 'private.wiki_move_page']) as function_name
    where has_function_privilege(role_name::name, function_name::regproc, 'execute')
  ),
  'client roles cannot execute Wiki writes'
);

select lives_ok($test$
  do $$
  declare
    v_space uuid;
    v_page uuid;
    r record;
  begin
    insert into private.wiki_spaces (ws_id, slug, title)
    values ('00000000-0000-0000-0000-000000000000', 'test-write-repair', 'Test')
    returning id into v_space;

    select * into r from private.wiki_put_page(
      v_space, 'guide', 'Guide', 'markdown', 'stale', 'stale', 'stale',
      null, 3, null, null, null, null, '[{"space":"guide","path":"old"}]'
    );
    v_page := r.page_id;

    select * into r from private.wiki_put_page(
      v_space, 'guide', 'Guide', 'markdown', 'excerpt', 'title', 'body',
      null, null, 1, null, null, null,
      '[{"space":"guide","path":"new"},{"space":"guide","path":"new"}]'
    );
    assert r.status = 'unchanged' and r.revision = 1;
    assert (
      select excerpt = 'excerpt' and search_title = 'title' and search_body = 'body'
        and fts @@ websearch_to_tsquery('simple', 'title body')
        and position = 3 and revision = 1
      from private.wiki_pages where id = v_page
    );
    assert (
      select array_agg(target_path) = array['new']
      from private.wiki_page_links where page_id = v_page
    );
    assert (select count(*) = 1 from private.wiki_page_revisions where page_id = v_page);

    select * into r from private.wiki_put_page(
      v_space, 'guide', 'Placeholder', '', '', '', '',
      null, 0, null, null, null, null, '[]', true
    );
    assert r.status = 'unchanged' and r.revision = 1;
    assert (
      select title = 'Guide' and position = 3 and excerpt = 'excerpt'
      from private.wiki_pages where id = v_page
    );
    assert exists (
      select 1 from private.wiki_page_links where page_id = v_page and target_path = 'new'
    );
  end $$;
$test$, 'unchanged saves repair derived data without a revision and placeholder puts stay untouched');

select lives_ok($test$
  do $$
  declare
    v_space uuid;
    v_page uuid;
    r record;
  begin
    insert into private.wiki_spaces (ws_id, slug, title)
    values ('00000000-0000-0000-0000-000000000000', 'test-move-repair', 'Test')
    returning id into v_space;

    -- The missing manual row represents a hard-deleted ancestor.
    insert into private.wiki_pages (space_id, path, title)
    values (v_space, 'manual/a', 'Parent') returning id into v_page;
    insert into private.wiki_pages (space_id, path, title)
    values (v_space, 'manual/a/a', 'Child');

    select * into r from private.wiki_move_page(v_space, v_page, 'manual', 1, null);
    assert r.status = 'path_taken' and r.path = 'manual/a';
    assert (
      select count(*) = 2 from private.wiki_pages
      where space_id = v_space and path in ('manual/a', 'manual/a/a') and revision = 1
    );
    assert not exists (select 1 from private.wiki_page_redirects where space_id = v_space);
  end $$;
$test$, 'move rejects an overlapping ancestor even when the destination row is missing');

select * from finish();
rollback;
