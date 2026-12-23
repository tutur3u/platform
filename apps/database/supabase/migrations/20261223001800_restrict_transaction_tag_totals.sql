-- Signed-in members cannot call public.get_transaction_count_by_tag. It checks
-- manage_finance only and adds up confidential amounts, so a member without
-- view_confidential_amount could read them there. The application reads
-- private.get_transaction_tag_stats, which leaves those amounts out.
--
-- The function itself stays. It answers for auth.uid(), so service_role has no
-- use for it and gets no grant. Safe to apply again. No body, table, row or
-- policy changes.

set local lock_timeout = '5s';

revoke all on function public.get_transaction_count_by_tag(uuid)
  from public, anon, authenticated;

notify pgrst, 'reload schema';
