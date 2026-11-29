BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(4);

SELECT ok(
  private.cross_app_internal_app_names() @> array['docs-app', 'slides', 'sheets', 'wiki']::text[],
  'Office satellites and Wiki are cross-app token audiences'
);
SELECT ok(
  private.cross_app_internal_app_names() @> array[
    'ai', 'apps', 'calendar', 'chat', 'cms', 'colab', 'contacts', 'docs',
    'drive', 'finance', 'forms', 'git', 'hive', 'infra', 'inventory', 'learn',
    'lettin', 'mail', 'mastermind', 'meet', 'mind', 'mira', 'nova', 'parley',
    'pay', 'platform', 'qr', 'rewise', 'storefront', 'tanstack-web', 'tasks',
    'teach', 'tools', 'track', 'whiteboards', 'workspace', 'worlds'
  ]::text[],
  'every earlier audience stays registered'
);
SELECT is(
  cardinality(private.cross_app_internal_app_names()),
  (SELECT count(DISTINCT name)::int FROM unnest(private.cross_app_internal_app_names()) AS name),
  'audiences are unique'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'private.cross_app_internal_app_names()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.cross_app_internal_app_names()', 'EXECUTE'),
  'the audience list stays internal'
);

SELECT * FROM finish();
ROLLBACK;
