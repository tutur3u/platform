# shellcheck shell=bash
# Shared by build-android.sh and build-ios.sh. Source it from the app folder.
fail() { echo "EASY build: $1" >&2; exit 1; }

# Reads <flavor> <build number> and the public values README.md lists.
read_build() {
  local name
  flavor="${1:-}"; number="${2:-}"
  case "$flavor" in staging | production) ;; *) fail "unknown store flavor $flavor" ;; esac
  [[ "$number" =~ ^[1-9][0-9]{0,8}$ ]] || fail "the build number must be a whole number from 1"
  for name in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    API_BASE_URL TURNSTILE_SITE_KEY TURNSTILE_BASE_URL; do
    [ -n "${!name:-}" ] || fail "$name is missing"
  done
}

# Packages run their own code while the app compiles, so nothing secret may be
# in the environment. Matches by kind, which also covers names added later.
refuse_credentials() {
  local name
  while read -r name; do
    case "$name" in
      ACTIONS_ID_TOKEN_* | EASY_ANDROID_UPLOAD_KEY | EASY_APPLE_DISTRIBUTION_KEY | \
        *_TOKEN | *_PASSWORD | *_SECRET | *PRIVATE_KEY* | *_P12* | *KEYSTORE*)
        [ -z "${!name}" ] || fail "do not compile next to $name"
        ;;
    esac
  done < <(compgen -e)
}

# Which of the three apps to build or to expect. Usage: app_kind <true|false>
#   sample     one made-up family, no server
#   staff      the connected app with the sample family, for internal testers
#   connected  the connected app alone, the only one for parents
app_kind() {
  local staff="${EASY_STAFF_SAMPLE:-false}"
  case "$1/$staff" in
    true/false) echo sample ;;
    false/true) echo staff ;;
    false/false) echo connected ;;
    true/true) fail "a build is either the sample app or the staff app" ;;
    *) fail "the sample settings must be true or false" ;;
  esac
}

entry_of() {
  case "$1" in
    sample) echo internal.tsx ;;
    staff) echo staff.tsx ;;
    connected) echo index.tsx ;;
    *) fail "unknown app $1" ;;
  esac
}

only_github_hosted() {
  [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || fail "signing runs only on a GitHub-hosted runner"
}

sha256() { shasum -a 256 "$1" | cut -d ' ' -f 1; }

# The compile job reports this hash; it shows that the file arrived unchanged.
same_file() {
  [[ "$2" =~ ^[0-9a-f]{64}$ ]] || fail "the compiled file's SHA-256 is missing"
  [ "$(sha256 "$1")" = "$2" ] || fail "this is not the file the compile job reported"
}

app_id() {
  node -p 'const i = require("./distribution/identity.json"); i.baseId + i.flavors[process.argv[1]].suffix' "$flavor"
}
