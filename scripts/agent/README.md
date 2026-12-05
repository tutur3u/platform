# Agent scripts

## Seed a Git tracking ref

Run `bash scripts/agent/seed-tracking-ref.sh --repo <checkout> --source <URL-or-path> --canonical-sha <sha>` to seed or fast-forward `refs/remotes/origin/main` without changing the checked-out source. The script checks the proposed update in a temporary ref, refuses named remotes including legacy entries, and verifies ancestry without Git replacement refs or grafts.

Obtain the canonical SHA directly from the upstream before running the guard. A stale SHA proves only that the resulting ref contains that commit. It cannot prove the ref has reached the current upstream tip.

A nonzero exit requires investigation before continuing. If the result says `ref-written=yes`, read back the ref before retrying. Run `node --test scripts/agent/seed-tracking-ref.test.mjs` for the offline tests. They create disposable repositories and do not contact a host.
