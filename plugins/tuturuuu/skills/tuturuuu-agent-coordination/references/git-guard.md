# Git guard on fleet machines

You may create remote work branches on `tutur3u/platform` and `upskii/platform`
without asking. Assign one owner per branch. The owner deletes it promptly
after merge or abandonment and verifies removal. Before pushing to the public
`tutur3u/platform` repository, have someone other than the author review every
commit outside `main` for private material. Follow the root `AGENTS.md` and
`apps/docs/build/development-tools/git-guard.mdx` for the full rules.

Follow [landing on main](../../../../../apps/docs/build/development-tools/git-guard.mdx#landing-on-main)
for routine work and PR exceptions. Never bypass protections. Keep security
repairs private until the fix is live. On `upskii/platform`, open a PR only
when the user explicitly asks.
The guard allows ordinary branch creation and restricts subsequent updates
by default.

- Check a machine with `ttr git guard status --json` before relying on it. The
  hook must be current with the global hooksPath active, the gh guard must be
  active, and every working clone must show `guarded: true`. Check that
  `config.ffOnlyBranches` includes both `main` and `production`.
- If a push is refused, check the reason with the branch owner. Do not retry
  with `--no-verify`, a renamed branch, `gh api`, or an MCP tool.
- A real exception needs `ttr git guard allow-once` with `--reason` and
  `--approved-by`, created only after the approver says so. It is logged and
  single use. Never create one for a lane's convenience.
- Verify rollout with the local bare repositories in
  `packages/sdk/src/cli/git-guard-push.test.ts` and the PR fixtures in
  `packages/sdk/src/cli/git-guard-gh.test.ts`. Never use a real remote push
  or pull request to test the guard.
- A clone that `status` reports as bypassing the guard is fixed with
  `ttr git guard install --repo <path>`, not by editing hooks by hand.
