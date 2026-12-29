---
name: tuturuuu-pr-merge-sync
description: "Complete authorized Tuturuuu PR merges or main-to-production sync with exact-SHA CI verification."
---

# Tuturuuu PR Merge Sync

Complete the requested integration through review resolution, the quiet window,
merge, and exact-SHA main CI. Run `bun git-sync` and production verification only
when production delivery is authorized. Keep open PR work in an isolated `.worktrees/` checkout with immediate `bun install`.
Use exact-head CI for builds; do not run builds or build-triggering setup locally.

Read `references/merge-procedure.md` for Required Gates, native asynchronous continuation, and
failure recovery when preparing a merge or sync. You may create remote work
branches without asking. Follow the branch ownership, review and cleanup rules
in the root `AGENTS.md`. For routine changes, follow
[landing on main](../../../../apps/docs/build/development-tools/git-guard.mdx#landing-on-main).
For PRs, retain independent review and squash merging. Use the [stack procedure](../../../../apps/docs/build/development-tools/stacked-pull-requests.mdx#merge-a-verified-prefix)
for native stacks. Verify every layer in the authorized contiguous prefix and
recheck membership, bases and heads immediately before submission. For manual
chains, squash the parent first, then verify the retargeted child diff and
repeat the gates. Preserve repository protections on every path.

Use the requested quiet duration (5 minutes if unspecified). New comments or
review activity or pushed commits restart it; with no comments, start at PR
creation. Fresh commits require checks/review against the new head. Recheck the
PR number, head, unresolved threads, activity, and terminal checks immediately before merging; use `--match-head-commit <head-sha>` for
ordinary PRs and manual chains.
A policy block requires resolving the unmet rule before resubmission.

Do not sync until every workflow on the exact merge SHA is green. Fetch again
before sync: if main advanced with unrelated commits, retain the approved SHA
and obtain authorization for broader promotion. Do not move a shared checkout
or claim local branch equality when its owner prevents updating it.

Read the review-comments skill when threads need work and the commit skill when
staging or committing. Those operations stay within the user's authorized scope.
Keep the worktree until all requested delivery gates are complete; remove
only the completed clean worktree and its local task branch. Report PR/merge SHA,
quiet-window evidence, check outcomes, sync result, and remaining delivery limits.
