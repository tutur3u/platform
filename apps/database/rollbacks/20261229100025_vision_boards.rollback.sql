-- Switch the routes off first. Refuses while a board, a photo or a file that is
-- still to be removed is there, because dropping the tables would lose them.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

lock table private.vision_boards, private.vision_photos, private.vision_board_photos,
  private.vision_photo_removals in access exclusive mode;
do $$
begin
  if exists (select 1 from private.vision_boards)
    or exists (select 1 from private.vision_photos)
    or exists (select 1 from private.vision_photo_removals) then
    raise exception 'Vision boards are not empty' using errcode = '55000';
  end if;
end;
$$;

drop function private.vision_forget_removals(text[]);
drop function private.vision_claim_removals();
drop function private.vision_read_photo(uuid, uuid, uuid);
drop function private.vision_finish_photo(text, boolean);
drop function private.vision_reserve_photo(uuid, uuid, uuid, text, integer, integer, integer, text, bigint);
drop function private.vision_step(uuid, uuid, uuid, text, integer);
drop function private.vision_erase(uuid, uuid, integer);
drop function private.vision_put_board(uuid, uuid, uuid, text, text, smallint, uuid[], timestamptz, timestamptz, integer);
drop function private.vision_mark_unused(uuid, uuid[]);
drop function private.vision_read_board(uuid, uuid, uuid);
drop function private.vision_list_boards(uuid, uuid, uuid);
drop function private.vision_board_json(private.vision_boards, boolean);
drop function private.vision_room(uuid, uuid, bigint);
drop function private.vision_usage(uuid, bigint);
drop function private.vision_is_owner(uuid, uuid, boolean);
drop table private.vision_board_photos;
drop table private.vision_photos;
drop table private.vision_boards;
drop table private.vision_photo_removals;
drop function private.vision_queue_removal();
commit;
