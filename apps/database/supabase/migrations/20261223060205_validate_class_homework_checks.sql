set local lock_timeout = '2s';
set local statement_timeout = '120s';

-- Checks existing rows against the homework limits. It runs apart from the
-- migration that added them, because this scan keeps reads and writes open
-- while adding a validated check would block them.
alter table private.user_group_posts
  validate constraint user_group_posts_homework_content_check;
alter table private.user_group_post_checks
  validate constraint user_group_post_checks_homework_results_check;
