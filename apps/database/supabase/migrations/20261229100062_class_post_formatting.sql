-- Formatted text, images and videos in class posts and their homework.
--
-- `content` and each homework `description` stay plain text: lists, searches,
-- Teach and apps without formatting read them. The new columns hold the
-- formatted text beside it. Readers use one only while its words still equal
-- the plain text, so an edit made elsewhere never shows old words.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

alter table private.user_group_posts
  add column formatted_content jsonb
    constraint user_group_posts_formatted_content_shape
    check (jsonb_typeof(formatted_content) = 'object'),
  -- What the teacher tells families about the homework as a whole, and the
  -- formatted description of each item:
  -- { "note": { "text": text, "content": document or null } or null,
  --   "items": { homework item ID: document } }
  add column homework_details_content jsonb
    constraint user_group_posts_homework_details_shape
    check (jsonb_typeof(homework_details_content) = 'object');

create or replace trigger zz_report_review_revision
  before insert or update on private.user_group_posts
  for each row execute function private.advance_report_review_revision(
    'title', 'content', 'notes', 'group_id', 'creator_id', 'post_approval_status',
    'approved_by', 'approved_at', 'rejected_by', 'rejected_at', 'rejection_reason',
    'homework_content', 'formatted_content', 'homework_details_content');

-- Files staff add to posts. They are kept in the workspace's storage; a post
-- names them by ID.
create table private.user_group_post_media (
  id uuid primary key,
  -- No foreign key: a row is the only record of a stored file, so it stays
  -- until the file is deleted.
  ws_id uuid not null,
  kind text not null check (kind in ('image', 'video')),
  path text not null unique,
  mime text not null,
  size_bytes bigint not null,
  uploaded_by uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  -- Set once the stored file was checked. Only then can a post show it.
  ready_at timestamptz,
  -- Set when a post is saved with the file, which is kept from then on.
  used_at timestamptz,
  -- Set when an unused file is about to be deleted. No post can take it.
  removing_at timestamptz,
  constraint user_group_post_media_keeps_used check (used_at is null or removing_at is null),
  constraint user_group_post_media_file check (case kind
    when 'image' then size_bytes between 1 and 10485760
      and mime in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')
    else size_bytes between 1 and 104857600
      and mime in ('video/mp4', 'video/quicktime') end)
);
create index user_group_post_media_unused
  on private.user_group_post_media (ws_id, created_at) where used_at is null;
alter table private.user_group_post_media enable row level security;
revoke all on table private.user_group_post_media
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table private.user_group_post_media to service_role;

commit;
