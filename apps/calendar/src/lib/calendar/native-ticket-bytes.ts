// Keep the provider's opaque code byte-for-byte. Each complete quartet of
// base64url characters maps to three bytes. Store separators and incomplete
// quartets literally, including non-canonical trailing bits.
// The signed length is negative for a packed run and nonnegative for literal bytes.
function field(bytes: Buffer, packed = false) {
  const size = Buffer.alloc(2);
  size.writeInt16BE(packed ? -bytes.length : bytes.length);
  return Buffer.concat([size, bytes]);
}

function packCode(code: string) {
  const parts: Buffer[] = [];
  let offset = 0;
  for (const match of code.matchAll(/(?:[A-Za-z0-9_-]{4}){3,}/gu)) {
    if (match.index > offset)
      parts.push(field(Buffer.from(code.slice(offset, match.index))));
    parts.push(field(Buffer.from(match[0], 'base64url'), true));
    offset = match.index + match[0].length;
  }
  if (offset < code.length) parts.push(field(Buffer.from(code.slice(offset))));
  return Buffer.concat(parts);
}

interface TicketFields {
  codeChallenge: string;
  expiresAt: number;
  userId: string;
  wsId: string;
  accountId?: string;
  client: string;
  redirectUri: string;
}

// The flow ID is GCM associated data. The provider selects a distinct key.
export function packTicket(flow: TicketFields, code: string) {
  const expiry = Buffer.alloc(6);
  expiry.writeUIntBE(flow.expiresAt, 0, 6);
  return Buffer.concat([
    Buffer.from(flow.codeChallenge, 'base64url'),
    expiry,
    ...[
      flow.userId,
      flow.wsId,
      flow.accountId ?? '',
      flow.client,
      flow.redirectUri,
    ].map((value) => field(Buffer.from(value))),
    packCode(code),
  ]);
}

// Only parse authenticated plaintext. The caller validates the reconstructed
// fields against the same schema used to sign state.
export function unpackTicket(bytes: Buffer) {
  const codeChallenge = bytes.subarray(0, 32).toString('base64url');
  const expiresAt = bytes.readUIntBE(32, 6);
  let offset = 38;
  function readField() {
    const size = bytes.readInt16BE(offset);
    offset += 2;
    const start = offset;
    offset += Math.abs(size);
    if (offset > bytes.length) throw new RangeError('Invalid ticket length');
    return bytes.toString(size < 0 ? 'base64url' : 'utf8', start, offset);
  }
  const userId = readField();
  const wsId = readField();
  const accountId = readField() || undefined;
  const client = readField();
  const redirectUri = readField();
  let code = '';
  while (offset < bytes.length) code += readField();
  return {
    userId,
    wsId,
    accountId,
    client,
    redirectUri,
    code,
    codeChallenge,
    expiresAt,
  };
}
