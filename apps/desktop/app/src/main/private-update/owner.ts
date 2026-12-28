import { createHash, createPublicKey } from 'node:crypto';

// Only the private owner build can include these reviewed digests. One binds
// the exact public configuration, the other the arm64 program before signing.
export const OWNER_POLICY: string | null =
  'ae7af8cd021f4ccd30c333bfef1cf075bc94703ff8ac815c60e94aaab98c01f0';
export const OWNER_AGE: string | null =
  '07af3c9eb6db71ff3a59ab89a08fa7af08bd80bbf4d8295b1c5fe0a61de2dc81';

export type PublicFeed = {
  repository: string;
  hostKey: string;
  approvalPem: string;
};

export function receiverEnabled(policy: unknown, age: unknown): boolean {
  if (policy === null && age === null) return false;
  for (const value of [policy, age]) {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
      throw new Error('Incomplete receiver pins');
  }
  if (policy === age) throw new Error('Invalid receiver pins');
  return true;
}

export function publicFeed(bytes: Buffer, expected: string | null): PublicFeed {
  const refuse = (): never => {
    throw new Error('Invalid owner configuration');
  };
  if (
    !expected ||
    bytes.length > 2048 ||
    createHash('sha256').update(bytes).digest('hex') !== expected
  )
    return refuse();
  try {
    const { repository, hostKey, approvalPem } = JSON.parse(bytes.toString());
    if (
      typeof repository !== 'string' ||
      !/^[A-Za-z0-9_-]{1,39}\/[A-Za-z0-9_-]{1,100}$/.test(repository) ||
      typeof hostKey !== 'string' ||
      !/^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(hostKey) ||
      typeof approvalPem !== 'string' ||
      !approvalPem.startsWith('-----BEGIN PUBLIC KEY-----\n')
    )
      return refuse();
    const host = Buffer.from(hostKey.slice(12), 'base64');
    const sshHeader = Buffer.from(
      '0000000b7373682d6564323535313900000020',
      'hex'
    );
    const approval = createPublicKey(approvalPem);
    const config = { repository, hostKey, approvalPem };
    if (
      !host.subarray(0, 19).equals(sshHeader) ||
      approval.asymmetricKeyType !== 'ed25519' ||
      approval.export({ type: 'spki', format: 'pem' }) !== approvalPem ||
      approval
        .export({ type: 'spki', format: 'der' })
        .subarray(-32)
        .equals(host.subarray(19)) ||
      !Buffer.from(JSON.stringify(config)).equals(bytes)
    )
      return refuse();
    return config;
  } catch {
    return refuse();
  }
}
