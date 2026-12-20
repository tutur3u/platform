-- The original title check retains its minimum of one character. A UTF-8
-- title of at most 200 characters occupies at most 800 bytes.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.shortened_links
  add constraint title_strict_length_check check (char_length(title) <= 200),
  add constraint title_strict_bytes_check check (octet_length(title) <= 800);

commit;
