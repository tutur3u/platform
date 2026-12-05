#!/usr/bin/env bash
# F-1086 v2: guarded seed of a remote-tracking ref (default refs/remotes/origin/main)
# from a bootstrap source (local mirror path or URL). Supersedes v1
# (f1086-bootstrap-offline-20261205, sha256 cf0e62ad...) after review HOLD H1-H3.
#
# Replaces the unsafe startup pattern
#     git fetch <mirror> +refs/heads/main:refs/remotes/origin/main
# which lets a stale mirror force-rewind origin/main (Macbook1:
# d09321cb -> a692ae91 while the canonical read was 170eb8f5).
#
# Contract:
#   * --source must be a URL or path, never a configured remote name (H2): a
#     named remote makes git also write its configured fetch refmap
#     (+refs/heads/*:refs/remotes/<name>/*), bypassing quarantine and CAS.
#     Defense in depth: every fetch also passes an empty --refmap=.
#   * Fetch only into a per-run quarantine ref (unique per PID/random), deleted
#     on exit. Other runs' quarantine refs are never touched (N1).
#   * Every exit 0 proves, on the FINAL tracking ref value, that the canonical
#     SHA is a known commit and an ancestor of (or equal to) it (H1). This holds
#     for seeded, advanced, unchanged and retained-newer alike.
#   * Move the tracking ref only forward, by compare-and-swap update-ref.
#   * Every status line carries ref-written=yes|no. Exits other than 0 and 30
#     never wrote the tracking ref. Exit 30 is the only post-write failure (H3).
#   * Never touches HEAD, branches, index or worktrees; worktree/branch state is
#     snapshotted and checked BEFORE the write (26, untouched) and after it (30).
#   * No credential access: helpers disabled, askpass false, prompts disabled,
#     SSH BatchMode (appended to the host's existing ssh command, N3).
#
# Exit codes (status=..., ref-written=...):
#   0  seeded | advanced                     ref-written=yes, final contains canonical
#   0  unchanged | retained-newer            ref-written=no,  final contains canonical
#   2  usage error                           ref-written=no
#   20 source does not advertise the branch  missing-advertised-source   ref-written=no
#   21 source unreachable/auth/fetch failed  source-unavailable          ref-written=no
#   22 candidate and tracking ref diverged   diverged                    ref-written=no
#   23 candidate lacks the canonical seed    unverified-seed             ref-written=no
#   24 canonical object unknown              canonical-unknown           ref-written=no
#   25 tracking ref changed concurrently before/at our CAS  cas-lost     ref-written=no
#   26 worktree/branch state changed before any write  invariant-violated ref-written=no
#   27 tracking ref is behind canonical and the source cannot repair it
#                                            behind-canonical            ref-written=no
#   28 tracking ref is off canonical ancestry off-canonical              ref-written=no
#   29 --source is a configured remote name  source-is-remote-name       ref-written=no
#   30 our CAS write landed, then the tracking ref or worktree/branch state changed
#                                            post-write-conflict         ref-written=yes
set -euo pipefail

usage() {
  echo "usage: $0 --repo DIR --source URL|PATH --canonical-sha SHA [--remote origin] [--branch main]" >&2
  echo "status=usage ref-written=no"
  exit 2
}

repo= source= canonical= remote=origin branch=main
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo=${2:-}; shift 2 ;;
    --source) source=${2:-}; shift 2 ;;
    --canonical-sha) canonical=${2:-}; shift 2 ;;
    --remote) remote=${2:-}; shift 2 ;;
    --branch) branch=${2:-}; shift 2 ;;
    *) usage ;;
  esac
done
[ -n "$repo" ] && [ -n "$source" ] && [ -n "$canonical" ] || usage
case "$canonical" in *[!0-9a-f]*|'') usage ;; esac
[ ${#canonical} -eq 40 ] || [ ${#canonical} -eq 64 ] || usage
case "$source" in -*) usage ;; esac
git check-ref-format "refs/remotes/$remote/$branch" || usage

export GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE=/dev/null
export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/usr/bin/false SSH_ASKPASS=/usr/bin/false
G() { git -C "$repo" -c credential.helper= -c core.askPass=/usr/bin/false "$@"; }
ssh_base=${GIT_SSH_COMMAND:-$(G config --get core.sshCommand 2>/dev/null || echo ssh)}
export GIT_SSH_COMMAND="$ssh_base -o BatchMode=yes"

track="refs/remotes/$remote/$branch"
quarantine="refs/f1086-quarantine/run-$$-${RANDOM}${RANDOM}-$(date +%s)/$remote/$branch"
written=no
emit() { echo "status=$1 ref=$track ref-written=$written ${2:-}"; }
cleanup() { G update-ref -d "$quarantine" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# Git can resolve legacy remote names that git remote does not list.
is_source_remote_name() {
  if G remote 2>/dev/null | grep -qxF -- "$source"; then
    return 0
  fi
  # Git legacy remotes require a single path component other than dot or dot-dot.
  case "$source" in */*|.|..) return 1 ;; esac
  local git_common_dir
  git_common_dir=$(G rev-parse --path-format=absolute --git-common-dir) || return 1
  [ -f "$git_common_dir/remotes/$source" ] || [ -f "$git_common_dir/branches/$source" ]
}
if is_source_remote_name; then
  emit source-is-remote-name "source=$source (pass the URL or path, not a remote name)"; exit 29
fi

snapshot() { # HEAD of every worktree + all local branches; must be invariant
  G worktree list --porcelain | grep -E '^(worktree|HEAD|branch|detached)' || true
  G for-each-ref --format='%(refname) %(objectname)' refs/heads
}
before=$(snapshot)
state_changed() { [ "$(snapshot)" != "$before" ]; }
read_track() { G rev-parse -q --verify "$track^{commit}" 2>/dev/null || true; }

current=$(read_track)

# 1. Source must advertise the branch (distinguish missing branch vs unreachable).
set +e
G ls-remote --exit-code "$source" "refs/heads/$branch" >/dev/null 2>&1
rc=$?
set -e
if [ $rc -eq 2 ]; then emit missing-advertised-source "source=$source"; exit 20; fi
if [ $rc -ne 0 ]; then emit source-unavailable "source=$source ls-remote-rc=$rc"; exit 21; fi

# 2. Fetch into this run's quarantine only; empty refmap = no configured side writes.
if ! G fetch -q --no-tags --no-write-fetch-head --refmap= "$source" "+refs/heads/$branch:$quarantine" >/dev/null 2>&1; then
  emit source-unavailable "source=$source fetch-failed"; exit 21
fi
candidate=$(G rev-parse --verify "$quarantine^{commit}")

# The tracking ref must not have moved while we fetched (side effect or other writer).
now=$(read_track)
if [ "$now" != "$current" ]; then
  emit cas-lost "expected=${current:-absent} found=${now:-absent} phase=pre-decision"; exit 25
fi

anc() { G merge-base --is-ancestor "$1" "$2"; }
require_canonical_known() {
  if ! G cat-file -e "$canonical^{commit}" 2>/dev/null; then
    emit canonical-unknown "canonical=$canonical candidate=$candidate current=${current:-absent}"; exit 24
  fi
}
pre_write_invariant() {
  if state_changed; then emit invariant-violated "phase=pre-write"; exit 26; fi
}
# Success without a write: final ref is $current; prove canonical ancestry on it.
finish_nowrite() { # status extra
  require_canonical_known
  if ! anc "$canonical" "$current"; then
    if anc "$current" "$canonical"; then
      emit behind-canonical "final=$current canonical=$canonical candidate=$candidate"; exit 27
    fi
    emit off-canonical "final=$current canonical=$canonical candidate=$candidate"; exit 28
  fi
  if state_changed; then emit invariant-violated "phase=no-write"; exit 26; fi
  final=$(read_track)
  if [ "$final" != "$current" ]; then
    emit cas-lost "expected=$current found=${final:-absent} phase=final"; exit 25
  fi
  emit "$1" "final=$final canonical=$canonical $2"; exit 0
}
# Write by CAS, then prove the final state.
write_and_finish() { # old status
  local old=$1 st=$2 final
  pre_write_invariant
  G update-ref -m "f1086 $st" "$track" "$candidate" "$old" || { emit cas-lost "phase=cas"; exit 25; }
  written=yes
  final=$(read_track)
  if [ "$final" != "$candidate" ]; then
    emit post-write-conflict "old=${old:-absent} new=$candidate final=${final:-absent} cause=ref-moved"; exit 30
  fi
  if state_changed; then
    emit post-write-conflict "old=${old:-absent} new=$candidate final=$final cause=worktree-or-branch-state"; exit 30
  fi
  if ! anc "$canonical" "$final"; then
    emit post-write-conflict "old=${old:-absent} new=$candidate final=$final cause=final-lacks-canonical"; exit 30
  fi
  emit "$st" "old=${old:-absent} final=$final canonical=$canonical"; exit 0
}
verify_candidate() {
  require_canonical_known
  if ! anc "$canonical" "$candidate"; then
    emit unverified-seed "candidate=$candidate canonical=$canonical"; exit 23
  fi
}

# 3. Decide.
if [ -z "$current" ]; then
  verify_candidate; write_and_finish "" seeded
fi
if [ "$candidate" = "$current" ]; then finish_nowrite unchanged ""; fi
if anc "$candidate" "$current"; then
  # Stale source (old mirror). Never rewind; the kept ref must itself be canonical.
  finish_nowrite retained-newer "stale-candidate=$candidate"
fi
if ! anc "$current" "$candidate"; then emit diverged "current=$current candidate=$candidate"; exit 22; fi
verify_candidate
write_and_finish "$current" advanced
