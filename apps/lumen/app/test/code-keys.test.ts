import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { holdsAnyKey, holdsKey, keySearch, PIECE } from '../src/data/code-keys';
import { parseCode, parseNotebook } from '../src/data/code-parse';
import { codeMime } from '../src/data/code-types';
import { MAIL } from '../src/data/mail-notes';
import { RAW_MAX_TEXT } from '../src/data/raw-types';
import { extractDocument } from '../src/data/text-extract';
import type { ImportRuns } from '../src/mind/import-runs';
import { redactStoredText } from '../src/secrets/redact';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

/** Invented, and put together here, so that no scanner takes this file for one that holds keys. */
const fill = (length: number) => 'Zq7Xw2'.repeat(20).slice(0, length);
const KEYS = {
  aws: `AKIA${'Q7ZX'.repeat(4)}`, github: `ghp${'_'}${fill(36)}`, stripe: `sk${'_'}live${'_'}${fill(24)}`, slack: `xoxb${'-'}${fill(24)}`,
  pem: `-----BEGIN RSA ${'PRIVATE'} KEY-----\n${fill(60)}\n-----END RSA ${'PRIVATE'} KEY-----`, google: `AIza${fill(35)}`, long: `sk${'-'}${fill(30)}`,
  jwt: `eyJ${fill(20)}.eyJ${fill(30)}.${fill(30)}`,
};
const WORD = `quill${'wort'}-harbour`;

test('keys, passwords and private keys are found in code', () => {
  for (const [name, key] of Object.entries(KEYS)) expect([name, holdsKey(`const a = [\n  "${key}",\n];`, 'TypeScript')]).toEqual([name, true]);
  const lines: [string, string][] = [
    ['Python', `DB_PASSWORD = "${WORD}"`], ['Python', `password='letmein'`], ['Python', `config["password"] = "${WORD}"`], ['Python', `os.environ.get("DB_PASSWORD", "${WORD}7")`], ['Python', `connect(user="a", passwd="${WORD}")`],
    ['TypeScript', `const password: string = '${WORD}';`], ['TypeScript', `{ "dbPassword": "${WORD}" }`], ['TypeScript', `const url = process.env.DB_PASSWORD ?? '${WORD}';`], ['TypeScript', `clientSecret: \`${WORD}\``], ['TypeScript', `apiKey: '${fill(32)}'`],
    ['TypeScript', `headers: { authorization: 'Bearer ${fill(32)}' }`], ['TypeScript', `connect('postgres://harbour:${WORD}@db.example/plans')`], ['PHP', `define('DB_PASSWORD', '${WORD}1');`], ['Go', `password := "${WORD}"`],
    ['C#', `var c = "Server=db;User=a;Password=${WORD}9;";`], ['Java', `private static final String PASSWORD = "${WORD}";`], ['SQL', `CREATE USER a IDENTIFIED BY '${WORD}';`], ['SQL', `ALTER ROLE a WITH PASSWORD '${WORD}';`],
    ['Shell', `export DB_PASSWORD=${WORD}`], ['Shell', `curl -u harbour:${WORD} https://db.example`], ['Dockerfile', `ENV API_TOKEN=${fill(24)}`], ['Make', `PASSWORD := ${WORD}`], ['TOML', `mat_khau = "${WORD}"`],
  ];
  for (const [language, line] of lines) expect([line, holdsKey(`first()\n${line}\nlast()`, language)]).toEqual([line, true]);
});

test('an address with which anyone can write into a chat is found wherever it stands', () => {
  const slack = `hooks.${'slack'}.com/services/T0LAMP7/B0LAMP7/${fill(24)}`;
  const ways = [slack, ...['discord.com', 'discordapp.com', 'ptb.discord.com'].map((site) => `${site}/api/webhooks/${'5550142'.repeat(2)}/${fill(40)}`)];
  for (const way of ways) for (const line of [`https://${way}`, way, `const to = 'https://${way}';`, `# Lamps\n\nWrite to <https://${way}?wait=true> first.`]) expect([line, holdsKey(line, 'TypeScript'), holdsAnyKey(line)]).toEqual([line, true, true]);
  for (const line of ['https://hooks.slack.com/services', 'https://slack.com/services/T0LAMP7', 'https://discord.com/channels/55501425550142/55501425550142', 'https://discord.com/api/webhooks/lamps'])
    expect([line, holdsKey(line, 'TypeScript')]).toEqual([line, false]);
});

/** With a number in it, as a value needs beside a name that can mean something else. */
const LAMP = `har${'bour'}7Lamp`;

test('short names, types, three quotes and values without a sign between are found too', () => {
  const lines: [string, string][] = [
    ['Python', `DB_PASS = "${WORD}"`], ['Python', `SMTP_PASS: str = "${WORD}"`], ['TypeScript', `const dbPass = '${WORD}';`], ['PHP', `$dbpass = '${WORD}';`], ['PHP', `define('DB_PASS', '${LAMP}');`],
    ['PHP', `'pass' => '${LAMP}',`], ['TypeScript', `const servicePass = '${LAMP}';`], ['TypeScript', `auth: { user: 'a@b.example', pass: '${WORD}' }`], ['TypeScript', `auth: {\n  user: 'a@b.example',\n  pass: '${WORD}',\n}`],
    ['Kotlin', `val dbPassword: String? = "${WORD}"`], ['Swift', `var password: String! = "${WORD}"`], ['Rust', `const PASSWORD: &'static str = "${WORD}";`], ['Go', `var password string = "${WORD}"`],
    ['Python', `password = """${WORD}"""`], ['Python', `password = '''${WORD}'''`], ['TypeScript', `<Login password={'${WORD}'} />`], ['TypeScript', `<Login password={ "${WORD}" } />`],
    ['Shell', `export MYSQL_PASS=${WORD}`], ['Shell', `set -gx DB_PASSWORD ${WORD}`], ['Shell', `setenv DB_PASSWORD ${WORD}`], ['Batch', `setx DB_PASSWORD ${WORD}`],
    ['Dockerfile', `ENV DB_PASSWORD ${WORD}`], ['Dockerfile', `ENV DB_PASS "${WORD}"`], ['Dockerfile', `ENV API_TOKEN ${fill(24)}`],
  ];
  for (const [language, line] of lines) expect([line, holdsKey(`first()\n${line}\nlast()`, language)]).toEqual([line, true]);
});

test('a password that a notebook gives to its command line is found, and other cells are judged as code', async () => {
  const read = (source: string, language = 'python') => extractDocument(Buffer.from(JSON.stringify({ metadata: { language_info: { name: language } }, cells: [{ cell_type: 'markdown', source: 'Tides' }, { cell_type: 'code', source, outputs: [] }] })), codeMime('a.ipynb')!);
  for (const [source, language] of [[`%env DB_PASSWORD=${WORD}`], [`%env DB_PASSWORD ${WORD}`], [`import os\n!export DB_PASSWORD=${WORD}`], [`!deploy \\\n  --password ${LAMP}`], [`%%bash\nexport DB_PASS=${WORD}`], [`export DB_PASSWORD=${WORD}`, 'bash']] as [string, string?][])
    expect([source, await read(source, language).then(() => 'read', (error) => error.code)]).toEqual([source, 'data_code_key']);
  for (const source of ['%matplotlib inline\npassword = settings.password_of_tides', '!pip install tides', '%env DB_PASSWORD', '%%time\npassword = ask_for_password2()'])
    expect([source, await read(source).then(({ text }) => text.includes('Tides'), (error) => error.code)]).toEqual([source, true]);
}, 60_000);

test('code that only speaks of passwords is no code with a password', () => {
  const lines = [
    '<input type="password" name="password" autoComplete="current-password" />', "const { password } = await request.json();", "password: 'string'", "password: z.string().min(8)", "if (!password) throw new Error('password_missing');",
    "const password = process.env.DB_PASSWORD;", 'password = os.environ["DB_PASSWORD"]', "'field.password': 'Your new password'", "password: 'Password'", "passwordLabel: 'Kennwort'", "const url = `postgres://${user}:${password}@${host}/plans`;",
    "tokenType: 'Bearer'", "const token = tokens[at];", "resetPassword('/account/reset')", "keys: ['password', 'token']", "import { hashPassword } from './password-hash';", "secret: '<your-secret>'", "password: '${DB_PASSWORD}'", "password: '********'",
    "const apiKey = getKey('primary');", "className=\"sk-spinner-with-a-long-name\"", "'http://localhost:3000/@scope/name'", "git clone git@github.com:harbour/plans.git", "// The token is kept for 30 days: see tokens.md",
  ];
  for (const line of lines) expect([line, holdsKey(line, 'TypeScript')]).toEqual([line, false]);
  const outcomes = [
    'pass: true', "status: 'pass'", "const compass = 'north-7';", "passThrough: 'stream2'", 'bypass = "cache1"', "const byPass = 'cache';", "{ pass: 'Bestanden' }", "{ pass: 'green', fail: 'red' }", "pass: '\\u2713'", "['pass', 'fail2']", 'def test_pass(): pass',
    'passed = "3 of 4"', "passive: 'p1x2'", "result = 'pass' if ok else 'fail'", "renderPass: 'shadow'", "encoder.beginRenderPass('main2')", "case 'pass': return 'tone-2';", "if (user.password != 'x1y2') {", "password = {'type': 'string', 'max': 12}", 'password = ""', 'password = """"""',
  ];
  for (const line of outcomes) expect([line, holdsKey(line, 'TypeScript')]).toEqual([line, false]);
  for (const line of ['ENV DB_PASSWORD $GIVEN', 'ENV DB_PASSWORD_FILE /run/secrets/db1', 'ENV TOKEN_ADDRESS https://harbour.example/tokens/1']) expect([line, holdsKey(line, 'Dockerfile')]).toEqual([line, false]);
  for (const line of ['DB_PASSWORD=$1', 'export TOKEN="$(cat token.txt)"', 'read -s password', 'if [ -z "$PASSWORD" ]; then']) expect([line, holdsKey(line, 'Shell')]).toEqual([line, false]);
});

test('text built to keep the search busy does not', () => {
  const start = performance.now();
  for (const piece of ['password', 'password: a', "password='", 'eyJ', '-eyJaaaaaaaaaa', 'a://', 'xy://a', '-----BEGIN A ', 'sk-', "'password = ", 'token"]  :', ' -u a', 'a', 'pass', 'user pass: ', 'password={ ', 'password: string ', 'env a ', '\nenv a', 'password="""', 'dbpass?: a? ',
    'password: ab1\n', '\npassword: true', 'name: password\n value: a', 'machine a.b ', '\nmachine a login b password c1', 'default login a ', 'a:5432:', '*:*:', 'a:5432:b:c:dddd\\', 'kind: Secret\ndata:\n a: b\n', 'data:\n', 'LS0tLS1CRUdJTi', '---\n'])
    expect([piece, holdsKey(piece.repeat(Math.ceil(400_000 / piece.length)).slice(0, 400_000), 'Shell')]).toEqual([piece, expect.any(Boolean)]);
  for (const row of [' data: \n', 'data:\n a:\n', ' data:\n  a: b\n', '\n', '  #\n', ' a\n'])
    expect([row, holdsKey(`kind: Secret\ndata:\n${row.repeat(Math.ceil(400_000 / row.length))}`, 'Shell')]).toEqual([row, false]);
  expect(performance.now() - start).toBeLessThan(10_000);
}, 30_000);

/** In a file whose language nobody knows, as one that is read although Lumen left it out. */
const found = (texts: string[]) => texts.filter(holdsAnyKey);
const base64 = (text: string) => Buffer.from(text).toString('base64');
const pem = (kind: string) => `-----BEGIN ${kind}-----\n${fill(60)}\n-----END ${kind}-----\n`;
const kube = (rows: string, kind = 'Secret') => `apiVersion: v1\nkind: ${kind}\nmetadata:\n  name: harbour-db\n${rows}\n`;

test('settings without quotes, files for signing in, and keys in base64 are found', () => {
  const texts = [
    `db:\n  password: ${WORD}`, `db:\n  password: ${WORD}\n  port: 5432`, `password: ${WORD} # of the harbour`, `# password: ${LAMP}`, `users:\n  - password: ${WORD}`, `"password": ${WORD}`, `db_password: letmein`, `DatabasePassword: ${WORD}`,
    `spring.datasource.password: ${WORD}`, `Password: ${LAMP}`, `user: a\npass: ${WORD}`, `password: >-\n  ${WORD}`, `password: !${WORD}`, `a: 1\r\npassword: ${WORD}\r\nb: 2\r\n`, `mat_khau: ${WORD}`,
    `apiKey: ${fill(32)}`, `users:\n- name: harbour\n  user:\n    token: ${fill(40)}`, `client_secret: ${fill(20)}`, `client_secret: 3f4fcf13-1b2c-4d5e-${'8f90-a1b2c3d4e5f6'}`,
    `env:\n  - name: DB_PASSWORD\n    value: ${WORD}`, `env:\n  - name: DB_PASSWORD\n    value: "${WORD}"`,
    `machine harbour.example login a password ${WORD}`, `machine harbour.example\n  login a\n  password ${WORD}\nmachine b.example login c`, `machine harbour.example password ${WORD} login a`, `machine localhost login a password ${WORD}`, `machine harbour login a password ${LAMP}`, `default login a password ${LAMP}`, `machine harbour.example port 21 login a password ${WORD}`, `machine harbour.example login a password "${WORD}"`,
    `harbour.example:5432:plans:a:${WORD}`, `# all\n*:*:*:a:${WORD}\n`, `localhost:5433:*:a:${WORD}\\:7`, `localhost:5432:plans:a:abcd-${WORD}`, 'localhost:5432:plans:a:4711', `harbour:7000:plans:a:${LAMP}`,
    ...['RSA', 'EC', 'DSA', 'ENCRYPTED', 'OPENSSH', ''].map((kind) => `tls.key: ${base64(pem(`${kind} ${'PRIVATE'} KEY`.trim()))}`), base64(pem(`PGP ${'PRIVATE'} KEY BLOCK`)), `client-key-data: ${fill(80)}`, `client-key-data: "${fill(80)}"`,
    kube(`data:\n  db: ${base64(WORD)}`), kube(`stringData:\n  user: ""\n  db: ${WORD}`), `data:\n  db: ${base64(WORD)}\nkind: Secret`, `kind: Secret # of the harbour\ndata: # all\n\n# the first\n  a:\n  db: ${base64(WORD)}`, `kind: List\nitems:\n  - kind: Secret\n    data:\n      db: ${base64(WORD)}`, kube(`data:\n  settings: |\n    ${WORD}`), `${kube('data:\n  port: "5432"', 'ConfigMap')}---\n${kube(`data:\n  db: ${base64(WORD)}`)}`,
    JSON.stringify({ kind: 'Secret', data: { db: base64(WORD) } }, null, 2),
  ];
  expect(found(texts)).toEqual(texts);
  // Scripts write such files, and those with a shape of their own are found in every language.
  for (const [language, text] of [['Shell', `cat > plan.yaml <<END\ndb:\n  password: ${WORD}\nEND`], ['Shell', `echo "machine harbour.example login a password ${WORD}" > ~/.netrc`], ['Shell', `echo "harbour.example:5432:plans:a:${WORD}" > ~/.pgpass`],
    ['Python', `LOGIN = "harbour.example:5432:plans:a:${WORD}"`], ['Python', `NETRC = """\nmachine harbour.example login a password ${WORD}\n"""`], ['TypeScript', `const key = '${base64(pem(`EC ${'PRIVATE'} KEY`))}';`], ['Terraform', kube(`data:\n  db: ${base64(WORD)}`)]] as const)
    expect([text, holdsKey(text, language)]).toEqual([text, true]);
});

test('settings, lists and sentences that only speak of keys are not kept out', () => {
  const texts = [
    'password: string', 'type: password', 'format: password', 'password: ${{ secrets.DB_PASSWORD }}', 'password: ${DB_PASSWORD}', 'password: $DB_PASSWORD', 'password: "{{ .Values.password }}"', 'password: {{ db_password }}', 'password: <your-password>', 'password: ********', 'password: true', 'password:', 'password: ""',
    'password: /run/secrets/db1', 'password: *shared7', 'password: !vault |\n  $ANSIBLE_VAULT;1.1;AES256', 'password: user.password2', 'password: getPassword2()', 'password: hash2,', 'password_file: /run/secrets/db1', 'passwords: 1200', 'passwordKey: db-pw2', 'secretName: harbour-tls-2', 'existingSecret: harbour-db-credentials-2026', 'secret: harbour-db-2', 'token: harbour-service-token-2026',
    'valueFrom:\n  secretKeyRef:\n    name: harbour-db-2\n    key: password', 'env:\n  - name: DB_PASSWORD\n    valueFrom:\n      secretKeyRef: harbour', 'env:\n  - name: DB_PASSWORD\n    value: $(GIVEN)', 'max_tokens: 4096', 'tokens: 1234567890123456', 'js-tokens: 4.0.0', 'generate-password: 1.7.1', 'generate-password: 1.7.1(react@18.3.1)', 'permissions:\n  id-token: write',
    'tests:\n  pass: 1200\n  fail: 3', 'Password: changed', 'Password: see the plan', 'password: forgotten', 'Password: Kennwort', 'password: contraseña', 'mat_khau: không', 'Token: none', 'Secrets: 12 of them',
    'Every machine asks for a login and a password when it starts.', 'The machine that login and password rules', 'machine learning needs no password today', 'default login and password rules', 'default login and password should be changed at once', 'machine harbour.example\n  login a\n', 'machine %s login %s password %s', 'machine harbour.example login a password $DB_PASSWORD',
    'password: Optional[str]', 'password: list[str]', 'password: ENV["DB"]', 'update_password: always', 'update_password: on_create', 'password: writeOnly', 'password: isRequired', '# password: see-readme',
    'server:8080:INFO:main:started1', 'web1:8080:GET:/plans:200ok', 'app.go:120:WARN:main:retry2', 'db:5432:ERROR:main:retry2', 'fe80:5432:ab:cd:ef12', 'seen at web1:8080:a:b:done2', 'web1:8080:a:b:done2 came back',
    'It left at 12:30:15:200:late', 'src.c:120:5:error:undefined', 'main.c:5432:12:error:missing', 'fe80:1:ab:cd:ef12:1:2:3', '00:1a:2b:3c:4d:5e', 'http://localhost:5432/plans:a:b', 'ports: 5432:5432', '$HOST:5432:$NAME:$USER:$DB_PASSWORD', 'The row is host:5432:database:user:password.', '*:*:*:*:*',
    `certificate-authority-data: ${base64(pem('CERTIFICATE'))}`, `client-certificate-data: ${base64(pem('CERTIFICATE'))}`, base64(pem('RSA PUBLIC KEY')), 'client-key-data: DATA+OMITTED', 'client-key: /home/a/client.key',
    kube('data:\n  port: "5432"\n  place: harbour', 'ConfigMap'), kube('data:\n  db: ${DB}\n  user: ""'), kube('type: Opaque'), `${kube('data:\n  port: "5432"', 'ConfigMap')}---\n${kube('type: Opaque')}`, kube('data:\n  place: harbour7', 'SealedSecret'),
    'lockfileVersion: 9\npackages:\n  js-tokens@4.0.0:\n    resolution: {integrity: sha512-abc123}\n', 'Dear all,\n\nthe password for the harbour gate has changed. Ask at the desk.\n\nPassword reset was yesterday.\n',
  ];
  expect(found(texts)).toEqual([]);
  // In code a name with a colon has a type or another name behind it, and in a Makefile the tasks that come first.
  for (const [language, text] of [['TypeScript', 'type Login = {\n  user: string\n  password: Password2\n}'], ['TypeScript', 'const login = {\n  user: a,\n  password: hash2\n}'], ['Python', 'class Login:\n    password: SecretStr2\n    token: str'], ['Make', 'reset-password: build-db\n\t./reset.sh'], ['Make', 'password: scripts/change.sh'], ['Just', 'reset-password: start\n  ./reset.sh'], ['Go', 'login := Login{\n  Password: given2}'], ['Swift', 'struct Login {\n  let password: Word2\n}']] as const)
    expect([text, holdsKey(text, language)]).toEqual([text, false]);
});

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const sent: string[] = [];
beforeEach(() => {
  data = temporaryHome(); files = temporaryHome(); sent.length = 0;
  const studio = fakeStudio({ loaded: 32_768 });
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: (input, init) => { sent.push(String(init?.body ?? '')); return studio.fetcher(input, init); } });
  app.store.setSetting('default.ask.provider', 'lmstudio');
  app.store.setSetting('default.ask.model', MODEL);
});
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;

test('a file with a key is left out as a whole, Activity names it, and nothing of it reaches a model', async () => {
  const root = join(realpathSync(files.home), 'Harbour');
  mkdirSync(root);
  const put = (content: Record<string, string>) => { for (const [name, text] of Object.entries(content)) writeFileSync(join(root, name), text); };
  // The key stands within the first letters that a model gets, and behind them.
  put({
    'plan.md': 'The harbour plan.', 'tide.ts': 'export const lighthouse = 3;',
    'config.py': `# zebrafinch\nDB_PASSWORD = "${WORD}"\nAWS = "${KEYS.aws}"\n`, 'pay.ts': `${'// zebrafinch\n'.repeat(300)}const stripe = '${KEYS.stripe}';`, 'dbPassword.ts': 'export const zebrafinch = 1;',
    'study.ipynb': JSON.stringify({ cells: [{ cell_type: 'code', source: '# zebrafinch', outputs: [{ text: KEYS.github }] }] }),
  });
  const { added: [id] } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  await call('POST', `/api/mind/sources/${id}/code`, { read: true });
  await call('PUT', '/api/mind/settings', { ai: true });
  await app.mind.run(true);

  const rows = () => Object.fromEntries((app.store.db.query('SELECT path, coalesce(reason, state) AS state FROM mind_files WHERE source_id = ? ORDER BY path').all(id!) as { path: string; state: string }[]).map(({ path, state }) => [path, state]));
  expect(rows()).toEqual({ 'config.py': 'data_code_key', 'dbPassword.ts': 'mind_secret', 'pay.ts': 'data_code_key', 'plan.md': 'done', 'study.ipynb': 'data_code_key', 'tide.ts': 'done' });
  const skipped = () => app.mind.timeline.list({ kind: 'skipped' }).map(({ count, detail }) => [count, detail]);
  expect(skipped()).toEqual([[1, null], [3, 'data_code_key: config.py, pay.ts, study.ipynb']]);
  expect((await call<ImportRuns>('GET', `/api/mind/sources/${id}/runs`)).runs).toMatchObject([{ added: 2, skipped: 4 }]);

  const secret = new RegExp(['zebrafinch', WORD, ...Object.values(KEYS).map((key) => key.slice(0, 24))].join('|'), 'i');
  // The two others were sent, so the request that is read here is the one that counts.
  expect(sent.join('\n')).toContain('harbour plan');
  expect(sent.join('\n')).toContain('lighthouse');
  expect(sent.join('\n')).not.toMatch(secret);
  for (const { name } of app.store.db.query("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[])
    expect([name, app.store.db.query(`SELECT * FROM "${name}"`).values().flat().some((value) => secret.test(value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : String(value)))]).toEqual([name, false]);

  // Looking again says nothing twice. Without the key the file is read.
  await app.mind.run(true);
  expect(skipped()).toHaveLength(2);
  put({ 'config.py': 'import os\nDB_PASSWORD = os.environ["DB_PASSWORD"]\n' });
  await app.mind.run(true);
  expect(rows()['config.py']).toBe('done');
}, 30_000);

test('it is left out of a chat and of single files too, and a document is not judged like that', async () => {
  const text = `DB_PASSWORD = "${WORD}"`, bytes = Buffer.from(text).toString('base64');
  await expect(call('POST', '/api/chat-files', { name: 'config.py', data: bytes })).rejects.toThrow('data_code_key');
  await expect(call('POST', '/api/mind/files', { name: 'config.py', data: bytes })).rejects.toThrow('data_code_key');
  await expect(extractDocument(Buffer.from(text), codeMime('a.rb')!)).rejects.toThrow('data_code_key');
  await call('POST', '/api/mind/files', { name: 'config.txt', data: bytes });
  expect(app.store.listRecords('mind-library').records.map(({ data }) => data.text)).toEqual([text]);
});

/** Files in the folder that hold the word, the database and its log included. */
const holding = (folder: string, word: string): string[] => readdirSync(folder, { withFileTypes: true, recursive: true })
  .filter((entry) => entry.isFile() && readFileSync(join(entry.parentPath, entry.name)).includes(word)).map(({ name }) => name);

test('Data keeps nothing of such a file, and still keeps the original of one it cannot read', async () => {
  const add = (name: string, text: string) => call<{ input: { id: string } }>('POST', '/api/data/raw', { collectionId: 'default-notes', source: 'file', name, value: Buffer.from(text).toString('base64'), prepare: false });
  const book = JSON.stringify({ cells: [{ cell_type: 'code', source: `%env DB_PASSWORD=${LAMP}`, outputs: [] }] });
  for (const [name, text] of [['config.py', `DB_PASS = "${LAMP}"`], ['study.ipynb', book]] as const) await expect(add(name, text)).rejects.toThrow('data_code_key');
  expect(await call('GET', '/api/data/raw?collection=default-notes')).toMatchObject({ items: [] });
  expect(holding(data.home, LAMP)).toEqual([]);
  await add('plan.pdf', `No page, but ${LAMP}.`);
  expect(holding(data.home, LAMP)).toHaveLength(1);
}, 30_000);

/** Lines of harmless code, at least so many letters. */
const calm = (letters: number) => 'tide = tide + 1  # nước\n'.repeat(Math.ceil(letters / 23));
const book = (cells: object[], more: object = {}) => JSON.stringify({ cells, ...more });
const codeCell = (source: unknown, ...outputs: object[]) => ({ cell_type: 'code', source, outputs });

test('a key behind what Lumen reads of a file is found, also where two pieces meet', () => {
  const read = (text: string | Uint8Array, language = 'Python') => { try { return parseCode(Buffer.from(text as string), language).length; } catch (error) { return (error as { code: string }).code; } };
  expect(read(`${calm(RAW_MAX_TEXT + 10)}DB_PASSWORD = "${WORD}"\n${calm(5_000)}`)).toBe('data_code_key');
  expect(read(`${calm(RAW_MAX_TEXT * 5)}key = "${KEYS.aws}"`)).toBe('data_code_key');
  // Without a single line end, as code made by a program can be.
  for (const back of [0, 1, 7, 20, 40, 60]) for (const [fill, line] of [['a = 1\n', `DB_PASSWORD = "${WORD}"\n`], ['a=1;', `DB_PASSWORD="${WORD}";`], ['a=1;', `k="${KEYS.aws}";`]] as const)
    expect([back, line, read(`${fill.repeat(PIECE).slice(0, PIECE - back)}${fill === 'a=1;' ? ';' : '\n'}${line}${fill.repeat(PIECE / 2)}`)]).toEqual([back, line, 'data_code_key']);
  expect(read(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${calm(RAW_MAX_TEXT + 10)}DB_PASSWORD = "${WORD}"`, 'utf16le')]))).toBe('data_code_key');

  // A long file without one is read as far as before, whatever letter a piece ends in.
  const long = calm(PIECE * 3);
  for (const start of ['', 'a', 'ab']) expect(parseCode(Buffer.from(start + long), 'Python')).toBe(`Language: Python\n\n${start}${long}`.slice(0, RAW_MAX_TEXT));
  expect(parseCode(Buffer.from(long.replaceAll('\n', '\r\n')), 'Python')).toBe(`Language: Python\n\n${long}`.slice(0, RAW_MAX_TEXT));
  // Half of a harmless value is not taken for a whole one.
  for (const back of [2, 5, 9, 12]) { const search = keySearch('Shell'); search.add(`${'a=1\n'.repeat(PIECE).slice(0, PIECE - back - 9)}\npassword=getpass()\n`); search.add('a=1\n'.repeat(PIECE / 2)); expect([back, search.end()]).toEqual([back, false]); }
}, 60_000);

test('everything a notebook holds is searched, also what is not read of it', () => {
  const read = (text: string) => { try { parseNotebook(Buffer.from(text)); return 'read'; } catch (error) { return (error as { code: string }).code; } };
  const cases: Record<string, string> = {
    'a long result': book([codeCell('run()', { text: [...calm(9_000).split(/(?<=\n)/), `DB_PASSWORD = "${WORD}"\n`] })]),
    'a result in colors': book([codeCell('run()', { text: `${calm(9_000)}\u001b[32m${KEYS.aws}\u001b[0m` })]),
    'a page': book([codeCell('run()', { data: { 'text/html': `<p>${KEYS.github}</p>`, 'text/plain': 'a page' } })]),
    'a value beside its name': book([codeCell('run()', { data: { 'application/json': { login: { password: WORD } } } })]),
    'what it says about itself': book([codeCell('run()')], { metadata: { api_token: fill(32) } }),
    'a late cell': book([codeCell(calm(RAW_MAX_TEXT + 10)), codeCell('run()'), codeCell(`%env DB_PASSWORD=${WORD}`)]),
    'an attachment': book([{ cell_type: 'markdown', source: 'Tides', attachments: { 'a.txt': { 'text/plain': [`password = '${WORD}'`] } } }]),
  };
  for (const [name, text] of Object.entries(cases)) expect([name, read(text)]).toEqual([name, 'data_code_key']);
  expect(read(book([codeCell(calm(RAW_MAX_TEXT + 10), { text: calm(9_000), data: { 'image/png': fill(100) } }), codeCell('run()')], { metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' } } }))).toBe('read');
}, 60_000);

test('neither a chat nor Data keeps a file whose key stands behind what is read, or code that cannot be searched', async () => {
  const files = { 'long.py': `${calm(RAW_MAX_TEXT + 10)}DB_PASSWORD = "${LAMP}"\n`, 'study.ipynb': book([codeCell('run()', { text: `${calm(9_000)}DB_PASSWORD = "${LAMP}"` })]) };
  const keep = (name: string, text: string) => {
    const value = Buffer.from(text).toString('base64');
    return [() => call('POST', '/api/chat-files', { name, data: value }), () => call('POST', '/api/mind/files', { name, data: value }), () => call('POST', '/api/data/raw', { collectionId: 'default-notes', source: 'file', name, value, prepare: false })];
  };
  for (const [name, text] of Object.entries(files)) for (const go of keep(name, text)) await expect(go()).rejects.toThrow('data_code_key');
  for (const [name, text] of [['study.ipynb', `{"cells": [ DB_PASSWORD = "${LAMP}"`], ['tide.go', `\0 ${LAMP}`]] as const) for (const go of keep(name, text)) await expect(go()).rejects.toThrow('data_file_invalid');
  expect(holding(data.home, LAMP)).toEqual([]);
}, 60_000);

test('code that is attached to a mail is only named, so a key in it stays out', async () => {
  const part = (name: string, text: string) => `--b\r\nContent-Type: text/plain; name="${name}"\r\nContent-Disposition: attachment; filename="${name}"\r\n\r\n${text}\r\n`;
  const mail = `From: a@harbour.example\r\nSubject: Tides\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nThe harbour plan.\r\n${part('run.sh', `# zebrafinch\nexport DB_PASSWORD=${WORD}`)}--b--\r\n`;
  const { text } = await extractDocument(Buffer.from(mail), MAIL);
  for (const seen of ['The harbour plan.', 'run.sh']) expect(text).toContain(seen);
  expect(text).not.toMatch(new RegExp(`zebrafinch|${WORD}`));
});

test('what is taken out of any text before it is kept knows few of these shapes, so code does not rely on it', () => {
  for (const key of [KEYS.google, KEYS.long]) expect(redactStoredText(`a ${key} b`)).toBe('a [redacted] b');
  for (const key of [KEYS.aws, KEYS.github, KEYS.stripe, KEYS.slack, KEYS.pem, KEYS.jwt, `password = "${WORD}"`]) expect(redactStoredText(key)).toBe(key);
});
