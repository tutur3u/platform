import { sha256 } from '@tuturuuu/research-core';
import {
  checkNode,
  hostIdPattern,
  nodeBaseUrl,
  serverKinds,
  type NodeRecord,
  type ServerKind,
} from './hosts';

export const maxServiceTokenDurationHours = 2160;
export const defaultServiceTokenDurationHours = 2160;

const rotationOwnerPattern = /^[A-Za-z0-9][A-Za-z0-9._@ -]{1,79}$/;
const placeholderOwners = new Set([
  'tbd',
  'todo',
  'none',
  'unknown',
  'unassigned',
  'n/a',
  'na',
  'owner',
  'ops',
  'someone',
  'somebody',
  'anyone',
  'nobody',
  'me',
  'admin',
  'root',
  'test',
  'team',
  'oncall',
  'on-call',
]);

export interface NodeAddInput {
  id: string;
  name: string;
  tunnelHostname: string;
  server: ServerKind;
  /** Named owner responsible for rotating the Access service token before expiry. */
  rotationOwner: string;
  /** Access service-token lifetime in hours (1..2160; defaults to 2160 = 90 days). */
  serviceTokenDurationHours?: number;
}

export interface NodePacket {
  node: NodeRecord;
  /** File name to content: PACKET.md, payloads/*.json, SHA256SUMS. */
  files: Record<string, string>;
}

/** Validates the Access service-token lifetime (1..2160 hours, 90 days max). */
export function checkServiceTokenDurationHours(hours: unknown): number {
  const value = hours ?? defaultServiceTokenDurationHours;
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > maxServiceTokenDurationHours
  )
    throw new TypeError(
      `serviceTokenDurationHours must be an integer between 1 and ${maxServiceTokenDurationHours} (90 days)`
    );
  return value;
}

/** Validates the named rotation owner recorded in the execution packet. */
export function checkRotationOwner(owner: unknown): string {
  const value = typeof owner === 'string' ? owner.trim() : '';
  if (
    !rotationOwnerPattern.test(value) ||
    placeholderOwners.has(value.toLowerCase())
  )
    throw new TypeError(
      '--rotation-owner must name a rotation owner (2-80 safe characters, not a placeholder)'
    );
  return value;
}

/** Default credential variable names for a node: RESEARCH_NODE_<ID>_ACCESS_CLIENT_{ID,SECRET}. */
export function nodeCredentialEnv(id: string) {
  const stem = `RESEARCH_NODE_${id.toUpperCase().replace(/-/g, '_')}_ACCESS_CLIENT`;
  return {
    accessClientIdEnv: `${stem}_ID`,
    accessClientSecretEnv: `${stem}_SECRET`,
  };
}

export function nodeRecord(input: NodeAddInput): NodeRecord {
  if (!hostIdPattern.test(input.id ?? ''))
    throw new TypeError(
      '--id must be 2-32 lowercase letters, digits or hyphens'
    );
  if (!serverKinds.includes(input.server))
    throw new TypeError(`--server must be ${serverKinds.join(', ')}`);
  return checkNode({
    id: input.id,
    name: input.name,
    tunnelHostname: input.tunnelHostname,
    server: input.server,
    ...nodeCredentialEnv(input.id),
  });
}

const api = 'https://api.cloudflare.com/client/v4';
/** First line of every shell block: an unset variable, failed command or failed pipe stage stops the block. */
export const shellPreamble = 'set -euo pipefail\numask 077';
const auth = '-H @"$CF_API_AUTH_HEADER_FILE"';

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Builds the one-use provider packet that registers a GPU node behind
 * Cloudflare Tunnel and Access. It is data only: nothing here logs in, calls
 * a provider, creates a tunnel, token, Access application or DNS record.
 * An operator executes the packet later under its own Security Desk ACK.
 */
export async function nodeAddPacket(input: NodeAddInput): Promise<NodePacket> {
  const node = nodeRecord(input);
  const durationHours = checkServiceTokenDurationHours(
    input.serviceTokenDurationHours
  );
  const rotationOwner = checkRotationOwner(input.rotationOwner);
  const tunnel = `research-node-${node.id}`;
  const host = node.tunnelHostname;
  const payloads: Record<string, string> = {
    'payloads/tunnel.jq': `{name: "${tunnel}", config_src: "local", tunnel_secret: ($secret | rtrimstr("\\n"))}\n`,
    'payloads/access-service-token.json': json({
      name: tunnel,
      duration: `${durationHours}h`,
    }),
    'payloads/access-application.json': json({
      name: `Research GPU node ${node.id}`,
      type: 'self_hosted',
      domain: host,
      session_duration: '24h',
      app_launcher_visible: false,
      auto_redirect_to_identity: false,
      service_auth_401_redirect: true,
    }),
    'payloads/access-policy.jq': `{name: "${tunnel}-service-token", decision: "non_identity", include: [{service_token: {token_id: $token}}]}\n`,
    'payloads/dns-record.jq': `{type: "CNAME", name: "${host}", content: ($tunnel + ".cfargotunnel.com"), proxied: true, comment: "${tunnel}"}\n`,
    'payloads/node.json': json(node),
  };
  const sums = await Promise.all(
    Object.entries(payloads).map(
      async ([name, text]) => `${await sha256(text)}  ${name}`
    )
  );
  const packet = `# Provider packet: register Research GPU node \`${node.id}\`

One-use. Data only: \`ttr research node add\` wrote this and made no provider
call. Executing it is a provider and credential write that needs a Security
Desk ACK naming this packet's SHA-256 (of \`SHA256SUMS\`), the operation
"register Research GPU node ${node.id}", the executor, an expiry and one use.
STOP is terminal: on any unexpected readback, stop and run Restore; never
retry a stopped write. Readback decides success.

| Field | Value |
| --- | --- |
| Node | ${node.name} (\`${node.id}\`), ${node.server} |
| Tunnel | \`${tunnel}\` (locally managed, \`config_src: local\`) |
| Hostname | \`${host}\` (proxied CNAME created LAST, after Access readback) |
| Endpoint Research calls | \`${nodeBaseUrl(node)}\` |
| Access | self-hosted application on the hostname, one service-token policy, \`originRequest.access.required: true\` in \`cloudflared\` |
| Service token lifetime | \`${durationHours}h\` (max \`${maxServiceTokenDurationHours}h\` / 90 days) |
| Rotation owner | ${rotationOwner} |
| Credentials Research reads | \`${node.accessClientIdEnv}\`, \`${node.accessClientSecretEnv}\` (names only) |

Executor environment (names only; values never in argv, chat or logs):
\`CLOUDFLARE_ACCOUNT_ID\`, \`CLOUDFLARE_ZONE_ID\`, \`CF_API_AUTH_HEADER_FILE\`
(a 0600 file holding one \`Authorization: Bearer …\` line, used with
\`curl -H @file\`), \`CUSTODY_DIR\` (a 0700 directory for the files below).
Every shell block starts with \`set -euo pipefail\` and \`umask 077\`. Run
steps 1-3 in order in one shell; Restore also runs in a fresh shell.

## 1. Preimage readback (read-only; every list must be empty)

\`\`\`sh
${shellPreamble}
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel?name=${tunnel}&is_deleted=false" > "$CUSTODY_DIR/preimage-tunnel.json"
curl -sS --fail-with-body ${auth} "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records?name=${host}" > "$CUSTODY_DIR/preimage-dns.json"
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps?domain=${host}" > "$CUSTODY_DIR/preimage-access-apps.json"
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/service_tokens?name=${tunnel}" > "$CUSTODY_DIR/preimage-service-tokens.json"
for f in tunnel dns access-apps service-tokens; do jq -e '.success and (.result | length == 0)' "$CUSTODY_DIR/preimage-$f.json"; done
\`\`\`

Any non-empty result: STOP (the hostname or names are taken).

## 2. Exact payloads and writes (Access verified before DNS)

The payload files are listed in \`SHA256SUMS\`; verify them first with
\`shasum -a 256 -c SHA256SUMS\`. Secrets move by file and stdin only.
Creation order is strict: tunnel, service token, Access application, policy,
readback of the application and policy, and DNS LAST.

\`\`\`sh
${shellPreamble}
# 2a. Tunnel (secret generated into custody, sent on stdin).
openssl rand -base64 32 > "$CUSTODY_DIR/tunnel-secret"
jq -n --rawfile secret "$CUSTODY_DIR/tunnel-secret" -f payloads/tunnel.jq \\
  | curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @- \\
    "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel" > "$CUSTODY_DIR/tunnel.json"
TUNNEL_ID=$(jq -er '.result.id' "$CUSTODY_DIR/tunnel.json")
jq -n --arg a "$CLOUDFLARE_ACCOUNT_ID" --arg t "$TUNNEL_ID" --rawfile s "$CUSTODY_DIR/tunnel-secret" \\
  '{AccountTag: $a, TunnelID: $t, TunnelSecret: ($s | rtrimstr("\\n"))}' > "$CUSTODY_DIR/${tunnel}.json"

# 2b. Access service token (<= ${maxServiceTokenDurationHours}h; rotation owner: ${rotationOwner}).
# The client secret is shown once: it goes straight to custody.
curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @payloads/access-service-token.json \\
  "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/service_tokens" > "$CUSTODY_DIR/service-token.json"
jq -er '.result.client_secret' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/${node.accessClientSecretEnv}"
jq -er '.result.client_id' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/${node.accessClientIdEnv}"
# The receipt keeps neither the client secret nor the client id: only the id's custody-file hash prefix.
CLIENT_ID_SHA8=$(shasum -a 256 "$CUSTODY_DIR/${node.accessClientIdEnv}" | cut -c1-8)
jq --arg h "$CLIENT_ID_SHA8" 'del(.result.client_secret, .result.client_id) | .result.client_id_sha256_8 = $h' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/service-token.receipt.json" && rm "$CUSTODY_DIR/service-token.json"
TOKEN_ID=$(jq -er '.result.id' "$CUSTODY_DIR/service-token.receipt.json")

# 2c. Access application on the hostname. Record its AUD for cloudflared originRequest.access.
curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @payloads/access-application.json \\
  "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps" > "$CUSTODY_DIR/access-app.json"
APP_ID=$(jq -er '.result.id' "$CUSTODY_DIR/access-app.json")
APP_AUD=$(jq -er '.result.aud' "$CUSTODY_DIR/access-app.json")
printf '%s\\n' "$APP_AUD" > "$CUSTODY_DIR/access-aud"

# 2d. Access application policy (only this service token).
jq -n --arg token "$TOKEN_ID" -f payloads/access-policy.jq \\
  | curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @- \\
    "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID/policies" > "$CUSTODY_DIR/access-policy.json"

# 2e. Readback of the Access application and policy BEFORE creating DNS. Any failure: STOP and run Restore.
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID" \\
  | jq -e --arg aud "$APP_AUD" '.result.domain == "${host}" and .result.type == "self_hosted" and .result.service_auth_401_redirect == true and .result.aud == $aud' \\
  || { echo 'STOP: Access application readback failed; run Restore' >&2; exit 1; }
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID/policies" \\
  | jq -e --arg t "$TOKEN_ID" '.result | length == 1 and .[0].decision == "non_identity" and .[0].include == [{service_token: {token_id: $t}}]' \\
  || { echo 'STOP: Access policy readback failed; run Restore' >&2; exit 1; }

# 2f. DNS LAST: proxied CNAME to the tunnel (only after step 2e passes).
jq -n --arg tunnel "$TUNNEL_ID" -f payloads/dns-record.jq \\
  | curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @- \\
    "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records" > "$CUSTODY_DIR/dns.json"
\`\`\`

On the GPU box: install \`$CUSTODY_DIR/${tunnel}.json\` at the
\`serve.tunnelCredentialsFile\` path (mode 0600, owner \`cloudflared\`), set
\`serve.access.teamName\` and \`serve.access.audTag\` (\`$APP_AUD\`) in the
\`gpu-node\` profile config, then install and start the units from
\`ttr research up --profile gpu-node --write <dir>\`.
Receipts record only \`shasum -a 256 <file> | cut -c1-8\` of each custody file.

## 3. Readback (success only if every check passes)

The unauthenticated \`/v1/models\` probe must return **exactly 401**; any other
status (including 200, 3xx, 403, 404 or any 5xx) is a STOP. The temporary
\`access-headers\` custody file is deleted immediately after the authenticated
readback and its deletion is recorded in \`$CUSTODY_DIR/readback-receipt.txt\`.

\`\`\`sh
${shellPreamble}
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID" | jq -e '.result.name == "${tunnel}" and .result.status == "healthy"'
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID" | jq -e '.result.domain == "${host}" and .result.type == "self_hosted" and .result.service_auth_401_redirect == true'
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID/policies" | jq -e --arg t "$TOKEN_ID" '.result | length == 1 and .[0].decision == "non_identity" and .[0].include == [{service_token: {token_id: $t}}]'
curl -sS --fail-with-body ${auth} "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records?name=${host}" | jq -e --arg t "$TUNNEL_ID.cfargotunnel.com" '.result | length == 1 and .[0].type == "CNAME" and .[0].content == $t and .[0].proxied'
UNAUTH_STATUS=$(curl -sS -o /dev/null -w '%{http_code}' ${nodeBaseUrl(node)}/models)
test "$UNAUTH_STATUS" -eq 401
trap 'rm -f "$CUSTODY_DIR/access-headers"; test ! -e "$CUSTODY_DIR/access-headers" && printf "access-headers: deleted on exit (%s)\\n" "$(date -u +%FT%TZ)" >> "$CUSTODY_DIR/readback-receipt.txt"' EXIT
printf 'CF-Access-Client-Id: %s\\nCF-Access-Client-Secret: %s\\n' "$(cat "$CUSTODY_DIR/${node.accessClientIdEnv}")" "$(cat "$CUSTODY_DIR/${node.accessClientSecretEnv}")" > "$CUSTODY_DIR/access-headers"
curl -sS --fail-with-body -H @"$CUSTODY_DIR/access-headers" ${nodeBaseUrl(node)}/models | jq -e '.data | length > 0'
rm -f "$CUSTODY_DIR/access-headers"
test ! -e "$CUSTODY_DIR/access-headers"
printf 'access-headers: deleted (%s)\\n' "$(date -u +%FT%TZ)" >> "$CUSTODY_DIR/readback-receipt.txt"
trap - EXIT
\`\`\`

Then add the node to the operator profile config (local only):
\`ttr research node add --id ${node.id} --name '${node.name}' --hostname ${host} --server ${node.server} --rotation-owner '${rotationOwner}' --register <config>\`
and set \`${node.accessClientIdEnv}\` / \`${node.accessClientSecretEnv}\` from the custody files in the
Research runtime's 0600 environment.

## 4. Restore (reverse order; ends at the preimage)

Restore works however far step 2 got, in a fresh shell: every id comes from
its custody file, a step whose file is absent or holds no id is skipped, and no
DELETE is ever sent with an empty id.

\`\`\`sh
${shellPreamble}
# Reverse of step 2: DNS first, then policy, Access app, service token, tunnel last.
custody_id() {
  [ -s "$CUSTODY_DIR/$1" ] || return 0
  jq -er '.result.id // empty | select(test("^[A-Za-z0-9-]{1,64}$"))' "$CUSTODY_DIR/$1" 2>/dev/null \\
    || echo "Restore: no id in $1; check it against the step 1 readback" >&2
}
DNS_ID=$(custody_id dns.json)
POLICY_ID=$(custody_id access-policy.json)
APP_ID=$(custody_id access-app.json)
TOKEN_ID=$(custody_id service-token.receipt.json)
TUNNEL_ID=$(custody_id tunnel.json)
if [ -n "$DNS_ID" ]; then
  curl -sS --fail-with-body -X DELETE ${auth} "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records/\${DNS_ID:?}"
fi
if [ -n "$APP_ID" ] && [ -n "$POLICY_ID" ]; then
  curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/\${APP_ID:?}/policies/\${POLICY_ID:?}"
fi
if [ -n "$APP_ID" ]; then
  curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/\${APP_ID:?}"
fi
if [ -n "$TOKEN_ID" ]; then
  curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/service_tokens/\${TOKEN_ID:?}"
fi
# On the GPU box: systemctl disable --now research-cloudflared research-model-server
if [ -n "$TUNNEL_ID" ]; then
  curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/\${TUNNEL_ID:?}/connections"
  curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/\${TUNNEL_ID:?}"
fi
\`\`\`

Rerun the step 1 readback: all four lists must be empty again. Remove the
node from the profile config and delete the custody files.
`;
  return {
    node,
    files: {
      'PACKET.md': packet,
      ...payloads,
      SHA256SUMS: `${sums.join('\n')}\n${await sha256(packet)}  PACKET.md\n`,
    },
  };
}
