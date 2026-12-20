-- Keep the original 1 to 200 character constraint.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.shortened_links
  drop constraint title_strict_bytes_check,
  drop constraint title_strict_length_check;

commit;
