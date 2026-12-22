#!/bin/sh
# Installs Lumen from this clone and starts it.
#   ./install.sh              install, set up and start
#   ./install.sh --no-start   install and set up only
#   ./install.sh --no-desktop skip desktop and URL registration
# Other options (for example --port 4800) are passed to "lumen start".
set -eu
CDPATH='' cd "$(dirname "$0")"

if ! command -v bun >/dev/null 2>&1; then
  echo "Lumen needs Bun 1.3 or newer. Install it from https://bun.sh and run this again." >&2
  exit 1
fi
if ! bun -e 'const [a, b] = Bun.version.split(".").map(Number); process.exit(a > 1 || (a === 1 && b >= 3) ? 0 : 1)'; then
  echo "Lumen needs Bun 1.3 or newer (found $(bun --version)). Run: bun upgrade" >&2
  exit 1
fi

start=1
desktop=1
port=4747
need_port=0
for argument do
  if [ "$need_port" -eq 1 ]; then
    port=$argument
    need_port=0
    continue
  fi
  case "$argument" in
    --no-start) start=0 ;;
    --no-desktop) desktop=0 ;;
    --port) need_port=1 ;;
    --port=*) port=${argument#--port=} ;;
  esac
done
for argument do
  shift
  case "$argument" in
    --no-start|--no-desktop) ;;
    *) set -- "$@" "$argument" ;;
  esac
done

# Exactly the versions in bun.lock, and no package may run install scripts.
bun install --frozen-lockfile --ignore-scripts --production
bun src/cli.ts setup
if [ "$desktop" -eq 1 ]; then
  bun src/cli.ts desktop install --auto "--port=$port" ||
    echo "Desktop setup was incomplete. See docs/desktop.md." >&2
fi

if [ "$start" -eq 1 ]; then
  exec bun src/cli.ts start "$@"
fi
echo "Start Lumen with: bun run lumen start"
