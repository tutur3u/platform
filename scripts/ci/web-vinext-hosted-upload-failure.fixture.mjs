import { createHash } from 'node:crypto';

// Secret-shaped values the failure tests plant in subprocess output. Every one
// is assembled at runtime, so no literal credential-looking string exists in
// the committed bytes and no secret-scanner exception is needed.
const join = (...parts) => parts.join('');

export function plantedSecrets(account) {
  const signature = Buffer.from(join('Bogus', 'Signature')).toString('base64');
  const password = join('pw', '-').repeat(4);
  const values = {
    token: join('cf', 'ut_') + 'Zq8Lw3Xn'.repeat(5),
    bearer: join('Bear', 'er ', 'ya', '29.') + 'A0ARrdaM9x'.repeat(5),
    account,
    urlQuery: join(
      'https://api.cloudflare.com/client/v4/accounts/',
      account,
      '/workers/scripts/x/versions?bindings_inherit=strict&sig=',
      signature
    ),
    urlCredentials: join('https://deploy-user:', password, '@host.invalid/x'),
    email: join('release.manager', '@', 'host.invalid'),
    hex32: createHash('md5').update('planted-hex32').digest('hex'),
    hex64: createHash('sha256').update('planted-hex64').digest('hex'),
    base64: Buffer.from('opaque-material-'.repeat(3)).toString('base64'),
    plain: 'plain-text-material-from-stderr',
  };
  // Pieces of the values above: a truncated or re-encoded copy still hits one.
  const fragments = [
    join('cf', 'ut_'),
    join('ya', '29'),
    password,
    'host.invalid',
    account.slice(0, 8),
    'bindings_inherit',
    signature.slice(0, 8),
    'plain-text',
    'Authorization',
  ];
  return { values, fragments };
}
