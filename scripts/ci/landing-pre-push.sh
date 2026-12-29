#!/bin/sh
# Install as the dedicated writer's chained pre-push hook, after the SDK guard.
# Fail closed on extra updates, deletions, aliases and unknown remotes.
set -eu
[ "$#" -eq 2 ] || exit 1
case "$1:$2" in
  origin:https://github.com/tutur3u/platform|origin:https://github.com/tutur3u/platform.git) ;;
  main-writer:git@github-landing-writer:tutur3u/platform.git) ;;
  *) exit 1 ;;
esac
LC_ALL=C awk -v remote="$1" '
  function sha(s) { return length(s) == 40 && s ~ /^[0-9a-f]+$/ && s !~ /^0+$/ }
  NR == 1 && NF == 4 && sha($2) && $1 == $2 {
    if (remote == "main-writer") {
      ok = ($3 == "refs/heads/main" && sha($4) && $2 != $4)
    } else {
      base = substr($3, 17, 40)
      ok = (sha(base) && $3 == "refs/heads/land/" base "-" $2 && length($4) == 40 && $4 ~ /^0+$/)
    }
  }
  END { exit !(NR == 1 && ok) }
'
