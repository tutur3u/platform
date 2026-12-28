import { GIT_GUARD_VERSION } from './git-guard-config';
import { DIRECT_PUSH_CLOSED } from './git-guard-policy';

export const shellQuote = (value: string) =>
  `'${value.replaceAll("'", "'\\''")}'`;

export const MANAGED_MARKER = '# Managed by ttr git guard';

/**
 * Client hooks the managed hooksPath dispatches. Each chains to the hook the
 * repository would otherwise run, so `.githooks/*`, Git LFS and similar keep
 * working. High-frequency hooks (reference-transaction, fsmonitor-watchman,
 * post-index-change) are deliberately not dispatched; `status` warns when a
 * chained directory relies on one.
 */
export const DISPATCHED_HOOKS = [
  'applypatch-msg',
  'pre-applypatch',
  'post-applypatch',
  'pre-commit',
  'pre-merge-commit',
  'prepare-commit-msg',
  'commit-msg',
  'post-commit',
  'pre-rebase',
  'post-checkout',
  'post-merge',
  'pre-push',
  'pre-auto-gc',
  'post-rewrite',
  'push-to-checkout',
  'sendemail-validate',
] as const;

export interface TemplateContext {
  runtime: string;
  entry: string;
  hooksDir: string;
  /** Global hooksPath that was configured before install, if any. */
  previousGlobal?: string;
  repos: string[];
}

const header = (name: string) =>
  `#!/bin/sh\n${MANAGED_MARKER} v${GIT_GUARD_VERSION} (${name})\n`;

/** Locate the hook this repository would have run without the guard. */
const chainLookup = (context: TemplateContext, name: string) => `
managed_dir=${shellQuote(context.hooksDir)}
top=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
common=$(git rev-parse --git-common-dir 2>/dev/null || echo .git)
case "$common" in /*) ;; *) common="$(pwd)/$common" ;; esac
chain=$(git config --get ttr-guard.chainHooksPath 2>/dev/null || true)
if [ -n "$chain" ]; then
  case "$chain" in /*) dir="$chain" ;; *) dir="$top/$chain" ;; esac
elif [ -n ${shellQuote(context.previousGlobal ?? '')} ]; then
  dir=${shellQuote(context.previousGlobal ?? '')}
else
  dir="$common/hooks"
fi
next="$dir/${name}"
if [ ! -x "$next" ] || [ "$(cd "$dir" 2>/dev/null && pwd -P)" = "$(cd "$managed_dir" 2>/dev/null && pwd -P)" ]; then
  next=""
fi
`;

export function dispatcherScript(context: TemplateContext, name: string) {
  if (name === 'pre-push') return prePushScript(context);
  return `${header(name)}${chainLookup(context, name)}
[ -n "$next" ] || exit 0
exec "$next" "$@"
`;
}

/**
 * One logged exception for the time the guard itself does not work. Pushes and
 * gh commands have a file each, so a gh read cannot use up a push exception.
 * Arguments: the problem, the guarded repository, and the refs or gh command.
 */
const brokenGuardException = (kind: 'push' | 'gh') => `
allow_when_broken() {
  once="$guard_home/allow-when-broken-${kind}"
  if [ -n "$(find "$once" -type f -size +0 -mmin -15 2>/dev/null)" ] && mv "$once" "$once.$$" 2>/dev/null; then
    why=$(tr '\\n' ' ' < "$once.$$" | tr -cd 'A-Za-z0-9 .,:_-' | cut -c1-200)
    rm -f "$once.$$"
    what=$(printf '%s' "$3" | tr -c 'A-Za-z0-9 ./,:_-' '?')
    if printf '{"at":"%s","user":"%s","event":"override-consumed","kind":"${kind === 'gh' ? 'pr' : 'push'}","repo":"%s","${kind === 'gh' ? 'command' : 'ref'}":"%s","code":"guard-failed","reason":"%s"}\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(id -un)" "$2" "$what" "$why" >> "$guard_home/log.jsonl"; then
      echo "ttr git guard: the guard does not work; allowed once ($why)." >&2
      return 0
    fi
  fi
  echo "ttr git guard: $1; refused. Reinstall with: ttr git guard install" >&2
  echo "For one approved exception, logged and valid for 15 minutes, run this and try again:" >&2
  echo "  echo '<who approved it>: <why>' > '$once'" >&2
  return 1
}
`;

/** Shell case that sets "repo" to the guarded repository named in $1. */
const guardedRepoCase = (context: TemplateContext) => `
guarded_repo() {
  repo=""
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
${context.repos
  .map((name) => name.toLowerCase())
  .map((name) => `    *${name}*) repo=${shellQuote(name)} ;;`)
  .join('\n')}
    *) ;;
  esac
  [ -n "$repo" ]
}
`;

function prePushScript(context: TemplateContext) {
  return `${header('pre-push')}${chainLookup(context, 'pre-push')}
runtime=${shellQuote(context.runtime)}
entry=${shellQuote(context.entry)}
tmp=$(mktemp "\${TMPDIR:-/tmp}/ttr-git-guard.XXXXXX") || exit 1
trap 'rm -f "$tmp"' EXIT HUP INT TERM
cat > "$tmp" || exit 1
guard_home=$(dirname "$managed_dir")
${guardedRepoCase(context)}${brokenGuardException('push')}
problem="the ttr CLI ($entry) is missing"
if [ -x "$runtime" ] && [ -f "$entry" ]; then
  "$runtime" "$entry" git guard hook pre-push "$1" "$2" < "$tmp"
  case $? in
    0) problem="" ;;
    3) exit 1 ;;
    *) problem="the guard failed" ;;
  esac
fi
if [ -n "$problem" ] && guarded_repo "$2"; then
  # Counted from the end: the local name comes first and may hold spaces.
  refs=$(awk 'NF { print $(NF - 1) }' "$tmp") || exit 1
  for ref in $refs; do
    case "$ref" in
      ${DIRECT_PUSH_CLOSED.map((name) => `refs/heads/${name}`).join('|')})
        echo "ttr git guard: $problem; refused. Pushes to ${DIRECT_PUSH_CLOSED.join(' and ')} wait until it works again: ttr git guard install" >&2
        exit 1 ;;
    esac
  done
  # Without refs Git sends nothing, so no exception is spent.
  if [ -n "$refs" ]; then
    allow_when_broken "$problem" "$repo" "$(printf '%s' "$refs" | tr '\\n' ',')" || exit 1
  fi
fi
[ -n "$next" ] || exit 0
"$next" "$@" < "$tmp"
`;
}

/** gh shim: passes ordinary commands straight through without starting Bun. */
export function ghShimScript(context: TemplateContext, binDir: string) {
  return `#!/bin/sh
${MANAGED_MARKER} v${GIT_GUARD_VERSION} (gh)
self_dir=${shellQuote(binDir)}
self_real=$(cd "$self_dir" 2>/dev/null && pwd -P)
real=""
old_ifs=$IFS
IFS=:
for d in $PATH; do
  [ -n "$d" ] || continue
  [ -x "$d/gh" ] || continue
  [ "$(cd "$d" 2>/dev/null && pwd -P)" = "$self_real" ] && continue
  real="$d/gh"
  break
done
IFS=$old_ifs
if [ -z "$real" ]; then
  echo "ttr git guard: no real gh found on PATH" >&2
  exit 127
fi
case " $* " in
  *" pr "*|*" issue "*|*" api "*|*" stack "*|*" run watch "*|*" run list "*|*" run ls "*|*" run view "*) ;;
  *) exec "$real" "$@" ;;
esac
runtime=${shellQuote(context.runtime)}
entry=${shellQuote(context.entry)}
guard_home=$(dirname "$self_dir")
${guardedRepoCase(context)}${brokenGuardException('gh')}
if [ -x "$runtime" ] && [ -f "$entry" ]; then
  TTR_GIT_GUARD_REAL_GH="$real" exec "$runtime" "$entry" git guard gh -- "$@"
fi
case " $* " in
  *" run watch "*|*" run list "*|*" run ls "*|*" run view "*)
    echo "ttr git guard: cached CI reads require ttr. Restore the CLI and run: ttr git guard refresh" >&2
    exit 1 ;;
  *" pr create "*|*" pr new "*|*" issue create "*|*" issue new "*|*" issue "*" create "*|*" issue "*" new "*|*" api "*|*" stack submit "*)
    guarded_repo "$*" || guarded_repo "$(git remote get-url origin 2>/dev/null)"
    # Only the first words: later arguments can hold credentials.
    command=$1
    case "$2" in ""|-*|*@*|*[?]*) ;; *) command="$1 $2" ;; esac
    allow_when_broken "the ttr CLI ($entry) is missing and this gh command may create a pull request or an issue" "$repo" "$command" || exit 1 ;;
esac
exec "$real" "$@"
`;
}

export const SHELL_BLOCK_START = '# >>> ttr git guard >>>';
export const SHELL_BLOCK_END = '# <<< ttr git guard <<<';

export const shellBlock = (binDir: string) =>
  `${SHELL_BLOCK_START}\nexport PATH=${shellQuote(binDir)}:"$PATH"\n${SHELL_BLOCK_END}\n`;

export function stripShellBlock(content: string) {
  const begin = content.indexOf(SHELL_BLOCK_START);
  if (begin < 0) return content;
  const finish = content.indexOf(SHELL_BLOCK_END, begin);
  if (finish < 0)
    throw new Error(
      'Incomplete ttr git guard shell block; inspect it before modifying this file.'
    );
  return (
    content.slice(0, begin) +
    content.slice(finish + SHELL_BLOCK_END.length).replace(/^\r?\n/u, '')
  );
}
