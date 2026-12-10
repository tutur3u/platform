const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const registry = require('./security-route-guard-registry');
const {
  missingPermissionHelper,
  routeIsGuarded,
} = require('./security-route-permissions');
const { REVIEWED_PUBLIC_ROUTES } = require('./security-route-public-allowlist');
const { everyMethodIsGuarded } = require('./security-route-verified-guards');

const repoRoot = path.resolve(__dirname, '../..');
const ROUTE = 'apps/web/src/app/api/example/route.ts';
const GUARDS = [
  'apps/web/src/lib/workspace-route-access.ts',
  'apps/web/src/lib/documents/authorize.ts',
  'apps/web/src/lib/wiki/http.ts',
  'apps/web/src/lib/office/http.ts',
  'packages/utils/src/workspace-helper.ts',
  'packages/meet-core/src/features/call/server/room-service.ts',
  'apps/hive/src/app/api/v1/hive/_shared.ts',
];

function proven(
  source,
  file = ROUTE,
  others = {},
  check = everyMethodIsGuarded
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'route-guards-'));
  try {
    for (const [target, body] of [
      ...GUARDS.map((guard) => [guard, 'export {};\n']),
      [file, source],
      ...Object.entries(others),
    ]) {
      fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
      fs.writeFileSync(path.join(root, target), body);
    }
    return check(root, file, source);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const ACCESS =
  "import { resolveWorkspaceRouteAccess } from '@/lib/workspace-route-access';\n";
const CHECK =
  "const access = await resolveWorkspaceRouteAccess(req, wsId, ['x']);";
const DENY = 'if (!access.ok) return access.response;';
const READ = 'return NextResponse.json(await read(wsId));';

function get(...lines) {
  return `export async function GET(req, { params }) {
  const { wsId } = await params;
  ${lines.join('\n  ')}
}
`;
}

test('a returned denial from the registered guard proves the method', () => {
  assert.equal(proven(ACCESS + get(CHECK, DENY, READ)), true);
  assert.equal(
    proven(
      ACCESS +
        get(
          'try {',
          CHECK,
          DENY,
          READ,
          '} catch (error) { return NextResponse.json({}, { status: 500 }); }'
        )
    ),
    true
  );
});

const NOT_ENFORCING = {
  'the result is ignored': get(CHECK, READ),
  'the denial is only logged': get(
    CHECK,
    'if (!access.ok) console.warn(access.response);',
    READ
  ),
  'the denial branch answers success': get(
    CHECK,
    'if (!access.ok) return NextResponse.json({});',
    READ
  ),
  'the denial return is conditional': get(
    CHECK,
    'if (!access.ok) { if (strict) return access.response; }',
    READ
  ),
  'the denial check is an else branch': get(
    CHECK,
    'if (skip) {} else if (!access.ok) return access.response;',
    READ
  ),
  'the guard runs only on one branch': get(
    'if (!isCron) {',
    CHECK,
    DENY,
    '}',
    READ
  ),
  'data is read before the guard': get(
    'const rows = await read(wsId);',
    CHECK,
    DENY,
    'return NextResponse.json(rows);'
  ),
  'data is read inside a call before the guard': get(
    'const rows = shape(await read(wsId));',
    CHECK,
    DENY,
    'return NextResponse.json(rows);'
  ),
  'a success response leaves before the guard': get(
    'if (preview) return NextResponse.json(sample);',
    CHECK,
    DENY,
    READ
  ),
  'a data helper returns before the guard': get(
    'if (preview) return listErrorLogs(wsId);',
    CHECK,
    DENY,
    READ
  ),
  'data is awaited between the guard and its check': get(
    CHECK,
    'await write(wsId);',
    DENY,
    READ
  ),
  'a swallowed error falls through to the read': get(
    'try {',
    CHECK,
    DENY,
    '} catch {}',
    READ
  ),
  'a return leaves between the guard and its check': get(
    CHECK,
    'if (cacheHit) return reply();',
    DENY,
    READ
  ),
  'a call runs between the guard and its check': get(
    CHECK,
    'publish(wsId);',
    DENY,
    READ
  ),
  'the check sits under another condition': get(
    CHECK,
    'if (strict) if (!access.ok) return access.response;',
    READ
  ),
  'the try around the guard is conditional': get(
    'if (strict) try {',
    CHECK,
    DENY,
    '} catch { return NextResponse.json({}, { status: 500 }); }',
    READ
  ),
  'a catch answers with a fallback': get(
    'try {',
    CHECK,
    DENY,
    READ,
    '} catch { return fallback(); }'
  ),
  'a catch can fall through': get(
    'try {',
    CHECK,
    DENY,
    '} catch { if (retry) { return NextResponse.json({}, { status: 500 }); } }',
    READ
  ),
  'a finally replaces the refusal': get(
    'try {',
    CHECK,
    DENY,
    READ,
    '} catch { return NextResponse.json({}, { status: 500 }); }',
    'finally { return reply(); }'
  ),
  'the status is only in the body': get(
    CHECK,
    'if (!access.ok) return Response.json({ status: 403, preview });',
    READ
  ),
  'the refusal branch can answer success': get(
    CHECK,
    'if (!access.ok) { if (guest) return reply(); return access.response; }',
    READ
  ),
  'another object answers before the guard': get(
    'if (cached) return cached.response;',
    CHECK,
    DENY,
    READ
  ),
  'the guard arguments await a write': get(
    'const access = await resolveWorkspaceRouteAccess(req, await write(wsId));',
    DENY,
    READ
  ),
  'a finally does work on the denied path': get(
    'try {',
    CHECK,
    DENY,
    READ,
    '} catch { return NextResponse.json({}, { status: 500 }); }',
    'finally { await write(wsId); }'
  ),
  'a chained call hides work behind an allowed await': get(
    'await req.json().then(async () => { await write(wsId); });',
    CHECK,
    DENY,
    READ
  ),
  'a function argument hides work behind an allowed await': get(
    'await createClient(async () => { await write(wsId); });',
    CHECK,
    DENY,
    READ
  ),
  'the refusal body carries data': get(
    CHECK,
    'if (!access.ok) return NextResponse.json({ preview: cached }, { status: 403 });',
    READ
  ),
  'the refusal body spreads data': get(
    CHECK,
    'if (!access.ok) return NextResponse.json({ ...cached }, { status: 403 });',
    READ
  ),
  'a refusal helper is handed data': get(
    'if (preview) return snapshotErrorResponse(cached);',
    CHECK,
    DENY,
    READ
  ),
};

for (const [label, handler] of Object.entries(NOT_ENFORCING)) {
  test(`a method is unproven when ${label}`, () => {
    assert.equal(proven(ACCESS + handler), false);
  });
}

test('a guard name from anywhere else does not count', () => {
  const handler = get(CHECK, DENY, READ);
  assert.equal(proven(handler), false);
  assert.equal(
    proven(
      `import { resolveWorkspaceRouteAccess } from '@/lib/other';\n${handler}`
    ),
    false
  );
  assert.equal(
    proven(
      `async function resolveWorkspaceRouteAccess() { return { ok: true }; }\n${handler}`
    ),
    false
  );
  assert.equal(proven(`/*\n${ACCESS}*/\n${handler}`), false);
});

test('one unproven method fails the whole route', () => {
  const guarded = ACCESS + get(CHECK, DENY, READ);
  assert.equal(
    proven(
      `${guarded}export async function POST(req) { return NextResponse.json(await write(req)); }\n`
    ),
    false
  );
  assert.equal(proven(`${guarded}export const POST = handler;\n`), false);
  assert.equal(proven(`${guarded}export const { POST } = handlers;\n`), false);
  assert.equal(
    proven(
      `${guarded}export const revalidate = 0, POST: Handler = () => reply();\n`
    ),
    false
  );
  assert.equal(proven(`${guarded}export * as POST from './write';\n`), false);
});

test('an OPTIONS handler needs its own proof', () => {
  const guarded = ACCESS + get(CHECK, DENY, READ);
  assert.equal(
    proven(
      `${guarded}export function OPTIONS() { return new Response(null, { headers: { 'x-row': cached } }); }\n`
    ),
    false
  );
});

test('a refusal may describe the request it rejects', () => {
  assert.equal(
    proven(
      ACCESS +
        get(
          'const body = await req.json().catch(() => null);',
          'const parsed = schema.safeParse(body);',
          "if (!parsed.success) return NextResponse.json({ error: 'Invalid', issues: parsed.error.issues }, { status: 400 });",
          CHECK,
          DENY,
          READ
        )
    ),
    true
  );
});

test('a quoted export name is not skipped', () => {
  assert.equal(
    proven(
      `${ACCESS + get(CHECK, DENY, READ)}async function save() { return write(); }\nexport { save as "POST" };\n`
    ),
    false
  );
});

test('a re-export is proven through the binding it names', () => {
  // A guard the file-wide match does not list, so only the per-method proof
  // can accept the route.
  const source = `import { authorizeDocumentsRequest } from '@/lib/documents/authorize';
${get(
  'const auth = await authorizeDocumentsRequest(req, wsId);',
  "if ('error' in auth) return auth.error;",
  READ
)}export async function save() { return NextResponse.json(await write()); }
`;
  const handlers = { 'apps/web/src/app/api/example/handlers.ts': source };
  const reexport = (names) =>
    proven(
      `export { ${names} } from './handlers';\n`,
      ROUTE,
      handlers,
      routeIsGuarded
    );
  assert.equal(reexport('GET'), true);
  assert.equal(reexport('save as POST'), false);
});

test('a caller refusal may precede the guard', () => {
  const resolve = 'const auth = await resolveSessionAuthContext(req);';
  const refuse = 'if (!auth.ok) return auth.response;';
  assert.equal(proven(ACCESS + get(resolve, refuse, CHECK, DENY, READ)), true);
});

test('a renamed re-export does not borrow a registered name', () => {
  const route =
    "import { officeItemRoute } from '@/lib/barrel';\nexport const GET = officeItemRoute(read);\n";
  const barrel = (names) => ({
    'apps/web/src/lib/barrel.ts': `export { ${names} } from '@/lib/office/http';\n`,
  });
  assert.equal(proven(route, ROUTE, barrel('officeItemRoute')), true);
  assert.equal(
    proven(route, ROUTE, barrel('officeWorkspaceRoute as officeItemRoute')),
    false
  );
});

const WIKI = "import { wikiSpaceRoute } from '@/lib/wiki/http';\n";

test('a registered wrapper proves the export it wraps', () => {
  assert.equal(
    proven(`${WIKI}export const GET = wikiSpaceRoute('canRead', read);\n`),
    true
  );
  assert.equal(
    proven(
      "const wikiSpaceRoute = (h) => h;\nexport const GET = wikiSpaceRoute('canRead', read);\n"
    ),
    false
  );
  assert.equal(
    proven(
      `${WIKI}export const GET = wikiSpaceRoute('canRead', read), POST = write;\n`
    ),
    false
  );
});

test('a wrapper that only requires sign-in is not a guard', () => {
  assert.equal(
    proven(
      "import { wikiRoute } from '@/lib/wiki/http';\nexport const GET = wikiRoute(read);\n"
    ),
    false
  );
});

const ROOM =
  "import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';\n";

test('a parameter that shadows a guard or handler name does not count', () => {
  assert.equal(
    proven(
      `${ROOM}export function GET(req, roomRoute) { return roomRoute(req); }\n`
    ),
    false
  );
  const local = `${ROOM}function run(req) { return roomRoute(req, read); }\n`;
  assert.equal(
    proven(`${local}export function GET(req) { return run(req); }\n`),
    true
  );
  assert.equal(
    proven(`${local}export function GET(req, { run }) { return run(req); }\n`),
    false
  );
});

test('a returned wrapper proves a method only when nothing precedes it', () => {
  const wrapped = 'return roomRoute(req, wsId, async (room) => read(room));';
  assert.equal(proven(ROOM + get(wrapped)), true);
  assert.equal(proven(ROOM + get('await write(wsId);', wrapped)), false);
  assert.equal(
    proven(
      ROOM + get('if (preview) return NextResponse.json(sample);', wrapped)
    ),
    false
  );
  assert.equal(
    proven(ROOM + get('roomRoute(req, wsId, async () => null);', READ)),
    false
  );
});

const HIVE =
  "import { requireHiveAccess, withHiveRoute } from '@/app/api/v1/hive/_shared';\n";

test('a logging wrapper is judged by its callback', () => {
  const file = 'apps/hive/src/app/api/v1/hive/example/route.ts';
  const handler = (body) =>
    `${HIVE}export async function POST(request) {
  return withHiveRoute(request, '/example', async () => { ${body} });
}
`;
  assert.equal(
    proven(
      handler(
        'const access = await requireHiveAccess(request); if (!access.ok) return access.response; return run();'
      ),
      file
    ),
    true
  );
  assert.equal(proven(handler('return run();'), file), false);
});

test('a local function around a guard is not followed', () => {
  const use = get('const access = await allow(req, wsId);', DENY, READ);
  assert.equal(
    proven(
      `${ACCESS}function allow(req, wsId) { return resolveWorkspaceRouteAccess(req, wsId, ['x']); }\n${use}`
    ),
    false
  );
});

test('a membership check must deny on !ok, not only on lookup failure', () => {
  const imported =
    "import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';\n";
  const check = 'const member = await verifyWorkspaceMembershipType({ wsId });';
  const lookup =
    "if (member.error === 'membership_lookup_failed') return NextResponse.json({}, { status: 500 });";
  const deny = 'if (!member.ok) return NextResponse.json({}, { status: 403 });';
  assert.equal(proven(imported + get(check, lookup, deny, READ)), true);
  assert.equal(proven(imported + get(check, lookup, READ)), false);
});

test("an `'error' in result` denial is recognized only when returned", () => {
  const imported =
    "import { authorizeDocumentsRequest } from '@/lib/documents/authorize';\n";
  const check = 'const auth = await authorizeDocumentsRequest(req, wsId);';
  const returned = "if ('error' in auth) return auth.error;";
  assert.equal(proven(imported + get(check, returned, READ)), true);
  assert.equal(
    proven(
      imported + get(check, "if ('error' in auth) log(auth.error);", READ)
    ),
    false
  );
  assert.equal(
    proven(
      imported + get(check, "if ('data' in auth) return auth.error;", READ)
    ),
    false
  );

  // The file-wide match cannot tell which method the check covers.
  const listed = 'const auth = await authorizeCalendarEventManagement(req);\n';
  assert.equal(missingPermissionHelper(listed + returned), true);
});

test('an await with no space before its operand is still inspected', () => {
  for (const line of ['await(write(wsId));', 'await[write(wsId)];']) {
    assert.equal(proven(ACCESS + get(line, CHECK, DENY, READ)), false, line);
  }
});

const SYNC_BODY = '{ return NextResponse.json({}, { status: 404 }); }\n';
const READS = '{ return NextResponse.json(await load()); }\n';

test('a function trusted as a refusal by its name must be synchronous', () => {
  for (const [name, call] of [
    ['notFound', 'notFound()'],
    ['respond', 'respond({}, { status: 403 })'],
    ['fail', 'fail(403)'],
  ]) {
    const early = `if (req.headers.get('x')) return ${call};`;
    const route = (helper) => ACCESS + helper + get(early, CHECK, DENY, READ);
    assert.equal(proven(route(`function ${name}() ${SYNC_BODY}`)), true, name);
    assert.equal(
      proven(route(`async function ${name}() ${READS}`)),
      false,
      name
    );
    assert.equal(
      proven(route(`const ${name} = () => load().then(Response.json);\n`)),
      false,
      name
    );
    assert.equal(proven(route('')), false, `${name} has no declaration`);
  }

  const caught = get(
    'try {',
    CHECK,
    DENY,
    READ,
    '} catch (error) { return errorResponse(); }'
  );
  assert.equal(
    proven(`${ACCESS}function errorResponse() ${SYNC_BODY}${caught}`),
    true
  );
  assert.equal(
    proven(`${ACCESS}async function errorResponse() ${READS}${caught}`),
    false
  );
});

test('an imported refusal function is judged where it is defined', () => {
  const route = (specifier) =>
    `${ACCESS}import { notFound } from '${specifier}';\n${get(
      "if (req.headers.get('x')) return notFound();",
      CHECK,
      DENY,
      READ
    )}`;
  const target = 'apps/web/src/lib/refusals.ts';
  const local = (body) =>
    proven(route('@/lib/refusals'), ROUTE, { [target]: body });
  assert.equal(local(`export function notFound() ${SYNC_BODY}`), true);
  assert.equal(local(`export async function notFound() ${READS}`), false);
  // The framework's `notFound` only throws.
  assert.equal(proven(route('next/navigation')), true);
});

// Only awaited calls ahead of the guard are inspected. A proof that rejects
// these shapes flips the expectation to false.
test('known limit: a call that is not awaited before the guard passes', () => {
  for (const lines of [
    ['write(wsId);', CHECK, DENY, READ],
    ['void write(wsId);', CHECK, DENY, READ],
    [
      'const pending = read(wsId);',
      CHECK,
      DENY,
      'return NextResponse.json(await pending);',
    ],
    ['const db = await createClient(write(wsId));', CHECK, DENY, READ],
    ['const id = await normalizeWsId(write(wsId));', CHECK, DENY, READ],
  ]) {
    assert.equal(proven(ACCESS + get(...lines)), true, lines[0]);
  }
});

test('every registered guard still exists in its defining file', () => {
  for (const table of Object.values(registry)) {
    for (const [name, entry] of Object.entries(table)) {
      for (const file of entry.files ?? entry) {
        const source = fs.readFileSync(path.join(repoRoot, file), 'utf8');
        assert.match(source, new RegExp(`\\b${name}\\b`), `${name} in ${file}`);
      }
    }
  }
});

test('every reviewed public route states what it returns', () => {
  for (const [file, entry] of Object.entries(REVIEWED_PUBLIC_ROUTES)) {
    assert.ok(entry.returns?.trim().length >= 10, `returns missing: ${file}`);
  }
});

test('editing the logic behind a thin public route flags it again', () => {
  const pinned = Object.entries(REVIEWED_PUBLIC_ROUTES).filter(
    ([, entry]) => entry.also
  );
  assert.ok(pinned.length > 0);
  for (const [file, entry] of pinned) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'route-pins-'));
    try {
      const files = [file, ...Object.keys(entry.also)];
      for (const target of files) {
        fs.mkdirSync(path.dirname(path.join(root, target)), {
          recursive: true,
        });
        fs.copyFileSync(path.join(repoRoot, target), path.join(root, target));
      }
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      assert.equal(routeIsGuarded(root, file, source), true, file);
      fs.appendFileSync(path.join(root, files[1]), '\n// edited');
      assert.equal(routeIsGuarded(root, file, source), false, file);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});
