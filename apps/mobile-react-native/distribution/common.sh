# shellcheck shell=bash
# Shared by build-android.sh and build-ios.sh. Source it from the app folder.
fail() { echo "MOBILE_RN build: $1" >&2; exit 1; }

# Reads <flavor> <build number>.
read_build() {
  flavor="${1:-}"; number="${2:-}"
  case "$flavor" in development | production) ;; *) fail "unknown store flavor $flavor" ;; esac
  [[ "$number" =~ ^[1-9][0-9]{0,8}$ ]] || fail "the build number must be a whole number from 1"
  [ "$flavor" != production ] || [[ "${MOBILE_BUILD_NAME:-}" =~ ^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$ ]] ||
    fail "MOBILE_BUILD_NAME must be major.minor.patch"
}

# Packages run their own code while the app compiles, so nothing secret may be
# in the environment. Matches by kind, which also covers names added later.
refuse_credentials() {
  local name
  while read -r name; do
    case "$name" in
      ACTIONS_ID_TOKEN_* | MOBILE_RN_*_KEY | MOBILE_RN_APPLE_PROFILE | MOBILE_RN_PLAY_SERVICE_ACCOUNT | \
        *_TOKEN | *_PASSWORD | *_SECRET | *PRIVATE_KEY* | *_P12* | *KEYSTORE*)
        [ -z "${!name}" ] || fail "do not compile next to $name"
        ;;
    esac
  done < <(compgen -e)
}

# The app's own entry connects to the servers. The test app opens the sample
# screens, which have an entry of their own. Both native builds read ENTRY_FILE.
choose_entry() {
  unset ENTRY_FILE
  [ "$flavor" = development ] || return 0
  [ -f index.preview.tsx ] || fail "index.preview.tsx, the sample entry, is missing"
  export ENTRY_FILE=index.preview.tsx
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

# Reads one field of the chosen flavor from identity.json.
identity() {
  node -p 'const i = require("./distribution/identity.json"), f = i.flavors[process.argv[1]];
    ({ id: i.baseId + f.suffix, ...f })[process.argv[2]] ?? ""' "$flavor" "$1"
}
app_id() { identity id; }
