#!/usr/bin/env bash
# Create one of EASY's two signing keys and store it in EASY's protected GitHub
# environment.
#
#   create-key.sh android <folder>   writes upload-certificate.pem there
#   create-key.sh ios <folder>       writes certificate-request.csr there
#
# Both written files are public. The key itself is only passed through pipes
# between this script, openssl and gh: it reaches no file, no command line, no
# environment variable and no output. Nothing keeps a copy, and GitHub never
# shows it again. A key that already exists is never replaced.
set +x
set -euo pipefail
# A crash must not write memory to disk, and gh must not log what it sends.
ulimit -c 0
unset DEBUG GH_DEBUG

repository=tutur3u/platform
environment=easy-store-beta
gh="${EASY_GH:-/opt/homebrew/bin/gh}"
fail() { echo "EASY key: $1" >&2; exit 1; }

case "${1:-}" in
  android) name=EASY_ANDROID_UPLOAD_KEY bits=4096 file=upload-certificate.pem ;;
  # Apple accepts only 2048 bits.
  ios) name=EASY_APPLE_DISTRIBUTION_KEY bits=2048 file=certificate-request.csr ;;
  *) fail "say android or ios" ;;
esac
[ -d "${2:-}" ] || fail "say which existing folder gets the public file"
file="$2/$file"
[ ! -e "$file" ] || fail "$file exists"

# The environment must release a secret to main only, and only after @vhpx (the
# number is that account's ID) approves the run, before one is stored.
settings="$("$gh" api "repos/$repository/environments/$environment")" ||
  fail "create the environment $environment first"
/usr/bin/jq -e '.can_admins_bypass == false and .deployment_branch_policy.custom_branch_policies == true' \
  > /dev/null <<< "$settings" || fail "$environment is not limited, or administrators can bypass it"
/usr/bin/jq -e '[.protection_rules[]? | select(.type == "required_reviewers") | .reviewers[]? | [.type, .reviewer.id]] == [["User", 81307469]]' \
  > /dev/null <<< "$settings" || fail "$environment must ask @vhpx, and nobody else, to approve each run"
branches="$("$gh" api "repos/$repository/environments/$environment/deployment-branch-policies")"
/usr/bin/jq -e '[.branch_policies[] | [.name, .type]] == [["main", "branch"]]' \
  > /dev/null <<< "$branches" || fail "$environment must allow the main branch and nothing else"
stored() { "$gh" secret list --repo "$repository" --env "$environment" --json name | /usr/bin/jq -r '.[].name'; }
names="$(stored)" || fail "could not read the names of the stored keys"
! grep -qx "$name" <<< "$names" || fail "$name exists; replacing it is a separate decision"

key="$(/usr/bin/openssl genpkey -algorithm RSA -pkeyopt "rsa_keygen_bits:$bits" 2> /dev/null)" ||
  fail "could not create the key"
if [ "$1" = android ]; then
  # Google Play requires a certificate that is valid beyond October 2033.
  public="$(printf '%s\n' "$key" | /usr/bin/openssl req -new -x509 -sha256 -days 10950 \
    -key /dev/stdin -subj '/CN=EASY Learning Center upload/O=Tuturuuu' 2> /dev/null)"
else
  public="$(printf '%s\n' "$key" | /usr/bin/openssl req -new -sha256 \
    -key /dev/stdin -subj '/CN=EASY Learning Center distribution/O=Tuturuuu' 2> /dev/null)"
fi || fail "could not create the public file"
printf '%s\n' "$public" > "$file"

# A pipe, because a here-document can become a temporary file.
if ! printf '%s\n' "$key" | "$gh" secret set "$name" --repo "$repository" --env "$environment" > /dev/null 2>&1; then
  key=""
  rm -f "$file"
  fail "GitHub did not store the key. If $name is listed in $environment, delete it there, then start again"
fi
key=""
names="$(stored)" || fail "could not read back the names of the stored keys"
grep -qx "$name" <<< "$names" || fail "GitHub does not list $name"
echo "Stored $name in $environment."
echo "Public file: $file"
