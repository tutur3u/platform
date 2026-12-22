-- Reverses apps/database/supabase/migrations/20261223060030_learning_xp_server_only.sql.
-- It grants execute on the two functions, and insert and update on
-- tulearn_learner_state, to signed-in users. Nothing else is granted. Use it
-- only if a caller was missed, and move that caller to the server next.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
grant execute on function
  -- tuturuuu: reviewed(function-grant): public.award_tulearn_xp(uuid,uuid,text,text,integer,text,jsonb) review=learning-xp-rollback
  public.award_tulearn_xp(uuid, uuid, text, text, integer, text, jsonb),
  -- tuturuuu: reviewed(function-grant): public.lose_tulearn_heart(uuid,uuid) review=learning-xp-rollback
  public.lose_tulearn_heart(uuid, uuid)
to authenticated;
grant insert, update on table public.tulearn_learner_state to authenticated;
commit;
