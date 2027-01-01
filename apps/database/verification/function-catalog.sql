-- Every function in public and private with its owner, grants, comment and
-- definition, as one checksum line each. Read only.
select p.oid::regprocedure, p.proowner::regrole, p.proacl,
  md5(pg_get_functiondef(p.oid)), md5(obj_description(p.oid, 'pg_proc'))
from pg_proc p
where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  and p.prokind <> 'a'
order by p.oid::regprocedure::text;
