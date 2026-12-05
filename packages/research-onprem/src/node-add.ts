import { sha256 } from '@tuturuuu/research-core';
import {
  checkNode,
  hostIdPattern,
  nodeBaseUrl,
  serverKinds,
  type NodeRecord,
  type ServerKind,
} from './hosts';

export interface NodeAddInput {
  id: string;
  name: string;
  tunnelHostname: string;
  server: ServerKind;
}

export interface NodePacket {
  node: NodeRecord;
  /** File name to content: PACKET.md, payloads/*.json, SHA256SUMS. */
  files: Record<string, string>;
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
  const tunnel = `research-node-${node.id}`;
  const host = node.tunnelHostname;
  const payloads: Record<string, string> = {
    'payloads/tunnel.jq': `{name: "${tunnel}", config_src: "local", tunnel_secret: ($secret | rtrimstr("\\n"))}\n`,
    'payloads/dns-record.jq': `{type: "CNAME", name: "${host}", content: ($tunnel + ".cfargotunnel.com"), proxied: true, comment: "${tunnel}"}\n`,
    'payloads/access-service-token.json': json({
      name: tunnel,
      duration: '8760h',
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
| Hostname | \`${host}\` (proxied CNAME to the tunnel) |
| Endpoint Research calls | \`${nodeBaseUrl(node)}\` |
| Access | self-hosted application on the hostname, one service-token policy |
| Credentials Research reads | \`${node.accessClientIdEnv}\`, \`${node.accessClientSecretEnv}\` (names only) |

Executor environment (names only; values never in argv, chat or logs):
\`CLOUDFLARE_ACCOUNT_ID\`, \`CLOUDFLARE_ZONE_ID\`, \`CF_API_AUTH_HEADER_FILE\`
(a 0600 file holding one \`Authorization: Bearer …\` line, used with
\`curl -H @file\`), \`CUSTODY_DIR\` (a 0700 directory for the files below).
Run every step with \`umask 077\` and \`set -euo pipefail\`.

## 1. Preimage readback (read-only; every list must be empty)

\`\`\`sh
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel?name=${tunnel}&is_deleted=false" > "$CUSTODY_DIR/preimage-tunnel.json"
curl -sS --fail-with-body ${auth} "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records?name=${host}" > "$CUSTODY_DIR/preimage-dns.json"
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps?domain=${host}" > "$CUSTODY_DIR/preimage-access-apps.json"
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/service_tokens?name=${tunnel}" > "$CUSTODY_DIR/preimage-service-tokens.json"
for f in tunnel dns access-apps service-tokens; do jq -e '.success and (.result | length == 0)' "$CUSTODY_DIR/preimage-$f.json"; done
\`\`\`

Any non-empty result: STOP (the hostname or names are taken).

## 2. Exact payloads and writes

The payload files are listed in \`SHA256SUMS\`; verify them first with
\`shasum -a 256 -c SHA256SUMS\`. Secrets move by file and stdin only.

\`\`\`sh
# 2a. Tunnel (secret generated into custody, sent on stdin).
openssl rand -base64 32 > "$CUSTODY_DIR/tunnel-secret"
jq -n --rawfile secret "$CUSTODY_DIR/tunnel-secret" -f payloads/tunnel.jq \\
  | curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @- \\
    "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel" > "$CUSTODY_DIR/tunnel.json"
TUNNEL_ID=$(jq -er '.result.id' "$CUSTODY_DIR/tunnel.json")
jq -n --arg a "$CLOUDFLARE_ACCOUNT_ID" --arg t "$TUNNEL_ID" --rawfile s "$CUSTODY_DIR/tunnel-secret" \\
  '{AccountTag: $a, TunnelID: $t, TunnelSecret: ($s | rtrimstr("\\n"))}' > "$CUSTODY_DIR/${tunnel}.json"

# 2b. DNS: proxied CNAME to the tunnel.
jq -n --arg tunnel "$TUNNEL_ID" -f payloads/dns-record.jq \\
  | curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @- \\
    "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records" > "$CUSTODY_DIR/dns.json"

# 2c. Access service token. The client secret is shown once: it goes straight to custody.
curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @payloads/access-service-token.json \\
  "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/service_tokens" > "$CUSTODY_DIR/service-token.json"
jq -er '.result.client_secret' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/${node.accessClientSecretEnv}"
jq -er '.result.client_id' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/${node.accessClientIdEnv}"
jq 'del(.result.client_secret)' "$CUSTODY_DIR/service-token.json" > "$CUSTODY_DIR/service-token.receipt.json" && rm "$CUSTODY_DIR/service-token.json"
TOKEN_ID=$(jq -er '.result.id' "$CUSTODY_DIR/service-token.receipt.json")

# 2d. Access application on the hostname, then 2e. its only policy.
curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @payloads/access-application.json \\
  "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps" > "$CUSTODY_DIR/access-app.json"
APP_ID=$(jq -er '.result.id' "$CUSTODY_DIR/access-app.json")
jq -n --arg token "$TOKEN_ID" -f payloads/access-policy.jq \\
  | curl -sS --fail-with-body ${auth} -H 'content-type: application/json' --data @- \\
    "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID/policies" > "$CUSTODY_DIR/access-policy.json"
\`\`\`

On the GPU box: install \`$CUSTODY_DIR/${tunnel}.json\` at the
\`serve.tunnelCredentialsFile\` path (mode 0600, owner \`cloudflared\`), then
install and start the units from \`ttr research up --profile gpu-node --write <dir>\`.
Receipts record only \`shasum -a 256 <file> | cut -c1-8\` of each custody file.

## 3. Readback (success only if every check passes)

\`\`\`sh
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID" | jq -e '.result.name == "${tunnel}" and .result.status == "healthy"'
curl -sS --fail-with-body ${auth} "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records?name=${host}" | jq -e --arg t "$TUNNEL_ID.cfargotunnel.com" '.result | length == 1 and .[0].type == "CNAME" and .[0].content == $t and .[0].proxied'
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID" | jq -e '.result.domain == "${host}" and .result.type == "self_hosted"'
curl -sS --fail-with-body ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID/policies" | jq -e --arg t "$TOKEN_ID" '.result | length == 1 and .[0].decision == "non_identity" and .[0].include == [{service_token: {token_id: $t}}]'
test "$(curl -sS -o /dev/null -w '%{http_code}' ${nodeBaseUrl(node)}/models)" != 200
printf 'CF-Access-Client-Id: %s\\nCF-Access-Client-Secret: %s\\n' "$(cat "$CUSTODY_DIR/${node.accessClientIdEnv}")" "$(cat "$CUSTODY_DIR/${node.accessClientSecretEnv}")" > "$CUSTODY_DIR/access-headers"
curl -sS --fail-with-body -H @"$CUSTODY_DIR/access-headers" ${nodeBaseUrl(node)}/models | jq -e '.data | length > 0'
\`\`\`

Then add the node to the operator profile config (local only):
\`ttr research node add --id ${node.id} --name '${node.name}' --hostname ${host} --server ${node.server} --register <config>\`
and set \`${node.accessClientIdEnv}\` / \`${node.accessClientSecretEnv}\` from the custody files in the
Research runtime's 0600 environment.

## 4. Restore (reverse order; ends at the preimage)

\`\`\`sh
curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID/policies/$(jq -er '.result.id' "$CUSTODY_DIR/access-policy.json")"
curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$APP_ID"
curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/access/service_tokens/$TOKEN_ID"
curl -sS --fail-with-body -X DELETE ${auth} "${api}/zones/$CLOUDFLARE_ZONE_ID/dns_records/$(jq -er '.result.id' "$CUSTODY_DIR/dns.json")"
# On the GPU box: systemctl disable --now research-cloudflared research-model-server
curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/connections"
curl -sS --fail-with-body -X DELETE ${auth} "${api}/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID"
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
