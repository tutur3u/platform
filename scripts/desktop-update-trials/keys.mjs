// Usage: keys.mjs, on a hosted Mac only. Gives the real signing session keys
// that were made here: none, a wrong one, one for somebody else, an expired one
// and, to show that this can tell them apart, a valid one. Returns for each if
// the work behind the session began. Nothing is signed and nothing is sent.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../desktop-canary/signed-use/mac.mjs';
import { withMacosSigning } from '../desktop-deployment/sign-macos.mjs';

const TEAM = 'AAAAAAAAAA';
const NAME = `Developer ID Application: Made Up (${TEAM})`;
const openssl = (...args) => run('/usr/bin/openssl', ...args);

export function makeKeys(folder) {
  mkdirSync(folder, { recursive: true });
  const at = (name) => join(folder, name);
  writeFileSync(
    at('ca.cnf'),
    `[req]\ndistinguished_name=n\nx509_extensions=c\nprompt=no\n[n]\nCN=Update trial keys\n[c]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n[ca]\ndefault_ca=d\n[d]\nnew_certs_dir=${folder}\ndatabase=${at('index')}\nserial=${at('serial')}\ndefault_md=sha256\npolicy=p\nunique_subject=no\nx509_extensions=l\n[p]\ncommonName=supplied\n[l]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n`
  );
  writeFileSync(at('index'), '');
  writeFileSync(at('serial'), '1000\n');
  const fresh = ['-newkey', 'rsa:2048', '-nodes', '-sha256'];
  openssl('req', '-x509', ...fresh, '-days', '30', '-config', at('ca.cnf'), '-keyout', at('ca.key'), '-out', at('ca.pem'));
  const day = (add) =>
    `${new Date(Date.now() + add * 86_400_000).toISOString().slice(2, 19).replace(/[-:T]/gu, '')}Z`;
  const make = (name, subject, from, to) => {
    openssl('req', '-new', ...fresh, '-subj', `/CN=${subject}`, '-keyout', at(`${name}.key`), '-out', at(`${name}.csr`));
    openssl('ca', '-batch', '-notext', '-config', at('ca.cnf'), '-cert', at('ca.pem'), '-keyfile', at('ca.key'), '-startdate', day(from), '-enddate', day(to), '-in', at(`${name}.csr`), '-out', at(`${name}.pem`));
    openssl('pkcs12', '-export', '-inkey', at(`${name}.key`), '-in', at(`${name}.pem`), '-passout', 'pass:made-up', '-out', at(`${name}.p12`));
    return readFileSync(at(`${name}.p12`)).toString('base64');
  };
  return {
    authority: at('ca.pem'),
    valid: make('valid', NAME, -1, 20),
    expired: make('expired', NAME, -20, -1),
    other: make('other', `Developer ID Application: Somebody (BBBBBBBBBB)`, -1, 20),
  };
}

export async function tryKeys(folder) {
  const { authority, valid, expired, other } = makeKeys(folder);
  // So that macOS takes the valid one for valid. This Mac is thrown away.
  run('sudo', '-n', 'security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'codeSign', '-k', '/Library/Keychains/System.keychain', authority);
  const good = {
    MACOS_DEVELOPER_ID_PROFILE_B64: 'bWFkZSB1cA==',
    MACOS_CERTIFICATE_P12_B64: valid,
    MACOS_CERTIFICATE_PASSWORD: 'made-up',
    MACOS_SIGNING_IDENTITY: NAME,
    APPLE_TEAM_ID: TEAM,
    APP_STORE_CONNECT_API_KEY_ID: 'made-up',
    APP_STORE_CONNECT_ISSUER_ID: 'made-up',
    APP_STORE_CONNECT_PRIVATE_KEY_P8_B64: 'bWFkZSB1cA==',
  };
  const cases = {
    valid: {},
    ...Object.fromEntries(Object.keys(good).map((name) => [`without ${name}`, { [name]: '' }])),
    'wrong password': { MACOS_CERTIFICATE_PASSWORD: 'other' },
    'not a certificate': { MACOS_CERTIFICATE_P12_B64: 'bWFkZSB1cA==' },
    'somebody else': { MACOS_CERTIFICATE_P12_B64: other },
    expired: { MACOS_CERTIFICATE_P12_B64: expired },
  };
  const results = [];
  for (const [name, change] of Object.entries(cases)) {
    Object.assign(process.env, good, change);
    let hasBegun = false;
    let said = null;
    try {
      await withMacosSigning(async () => {
        hasBegun = true;
      });
    } catch (error) {
      said = String(error?.message ?? error).slice(0, 300);
    }
    results.push({ name: `key: ${name}`, hasBegun, said });
  }
  for (const name of Object.keys(good)) delete process.env[name];
  return results;
}
