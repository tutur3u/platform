// The legacy redirect Worker's committed and rendered configuration must keep
// every serving redirect. apps/gateway/redirect-live-preimage.json pins the
// vars and service bindings read from the live tuturuuu-apex-redirect
// version. A release that drops an allowlisted app, a binding or the Tasks
// status would silently drop that app's live redirect, so any difference fails
// here until the pin is refreshed from a fresh provider read.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  parseJsonc,
  REDIRECT_CONFIG,
  readRedirectConfig,
  redirectPreimageProblems,
} from './active-app-mounts.mjs';

const PIN_PATH = fileURLToPath(
  new URL('../apps/gateway/redirect-live-preimage.json', import.meta.url)
);
const pin = JSON.parse(readFileSync(PIN_PATH, 'utf8'));

function appList(value) {
  return String(value ?? '')
    .split(',')
    .map((app) => app.trim())
    .filter(Boolean);
}

/** A binding as compared: every key, in a stable order. */
function exactBinding(entry) {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(entry ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
    )
  );
}

const livePreimageProblems = redirectPreimageProblems;

test('the pin is a complete serving redirect: every live app has its binding', () => {
  assert.equal(pin.worker, 'tuturuuu-apex-redirect');
  assert.match(pin.version.id, /^[0-9a-f]{8}-[0-9a-f-]{27}$/u);
  const bindings = new Set(pin.services.map(({ binding }) => binding));
  for (const app of appList(pin.vars.SUBDOMAIN_REDIRECT_APPS))
    assert.ok(bindings.has(`APP_${app.toUpperCase()}`), `${app} is unbound`);
  assert.equal(pin.vars.TASKS_LEGACY_REDIRECT_STATUS, '301');
});

test('the committed redirect config equals the live vars and bindings', () => {
  const committed = parseJsonc(readFileSync(REDIRECT_CONFIG, 'utf8'));
  assert.deepEqual(committed.vars, pin.vars);
  assert.deepEqual(
    committed.services.map(exactBinding).sort(),
    pin.services.map(exactBinding).sort()
  );
});

test('the rendered release keeps every live redirect and adds only reviewed hosts', () => {
  assert.deepEqual(
    livePreimageProblems(readRedirectConfig(false), pin, {
      additions: pin.reviewedAdditions,
    }),
    []
  );
});

test('the activated render still keeps every live redirect', () => {
  assert.deepEqual(
    livePreimageProblems(readRedirectConfig(true), pin, {
      allowUnreviewedAdditions: true,
    }),
    []
  );
});

test('any dropped app, binding or status fails the comparison', () => {
  const rendered = readRedirectConfig(false);
  const options = { additions: pin.reviewedAdditions };
  for (const app of appList(pin.vars.SUBDOMAIN_REDIRECT_APPS)) {
    const vars = {
      ...rendered.vars,
      SUBDOMAIN_REDIRECT_APPS: appList(rendered.vars.SUBDOMAIN_REDIRECT_APPS)
        .filter((entry) => entry !== app)
        .join(','),
    };
    assert.match(
      livePreimageProblems({ ...rendered, vars }, pin, options).join('\n'),
      new RegExp(`drops live app ${app}$`, 'mu')
    );
  }
  for (const entry of pin.services) {
    const services = rendered.services.filter(
      ({ binding }) => binding !== entry.binding
    );
    assert.match(
      livePreimageProblems({ ...rendered, services }, pin, options).join('\n'),
      new RegExp(`^${entry.binding} must bind`, 'mu')
    );
    const swapped = rendered.services.map((binding) =>
      binding.binding === entry.binding
        ? { ...binding, service: 'tuturuuu-other' }
        : binding
    );
    assert.notDeepEqual(
      livePreimageProblems({ ...rendered, services: swapped }, pin, options),
      []
    );
    const widened = rendered.services.map((binding) =>
      binding.binding === entry.binding
        ? { ...binding, entrypoint: 'Other' }
        : binding
    );
    assert.match(
      livePreimageProblems(
        { ...rendered, services: widened },
        pin,
        options
      ).join('\n'),
      new RegExp(`^${entry.binding} must bind`, 'mu')
    );
  }
  for (const name of Object.keys(pin.vars)) {
    const vars = { ...rendered.vars };
    delete vars[name];
    assert.notDeepEqual(
      livePreimageProblems({ ...rendered, vars }, pin, options),
      []
    );
  }
  const tasks307 = {
    ...rendered,
    vars: { ...rendered.vars, TASKS_LEGACY_REDIRECT_STATUS: '307' },
  };
  assert.match(
    livePreimageProblems(tasks307, pin, options).join('\n'),
    /TASKS_LEGACY_REDIRECT_STATUS is "307", live 301/u
  );
});

test('an unreviewed addition fails the comparison', () => {
  const rendered = readRedirectConfig(false);
  const options = { additions: pin.reviewedAdditions };
  const added = {
    ...rendered,
    vars: {
      ...rendered.vars,
      SUBDOMAIN_REDIRECT_APPS: `${rendered.vars.SUBDOMAIN_REDIRECT_APPS},ghost`,
      GHOST_LEGACY_REDIRECT_STATUS: '301',
    },
    services: [
      ...rendered.services,
      { binding: 'APP_GHOST', service: 'tuturuuu-ghost' },
    ],
  };
  assert.deepEqual(livePreimageProblems(added, pin, options), [
    'SUBDOMAIN_REDIRECT_APPS adds unreviewed app ghost',
    'unreviewed var GHOST_LEGACY_REDIRECT_STATUS="301"',
    'unreviewed binding APP_GHOST=tuturuuu-ghost',
  ]);
});

test('a dropped or altered reviewed addition status, app or binding fails parity', () => {
  const rendered = readRedirectConfig(false);
  const options = { additions: pin.reviewedAdditions };

  // Silently dropping a reviewed 307 canary var would promote to 301 unreviewed.
  const droppedStatusVars = { ...rendered.vars };
  delete droppedStatusVars.CHAT_LEGACY_REDIRECT_STATUS;
  assert.match(
    livePreimageProblems(
      { ...rendered, vars: droppedStatusVars },
      pin,
      options
    ).join('\n'),
    /reviewed var CHAT_LEGACY_REDIRECT_STATUS is undefined, expected "307"/u
  );

  // Flipping a reviewed 307 canary var to 301 without updating the pin must fail.
  const promotedVars = {
    ...rendered.vars,
    CHAT_LEGACY_REDIRECT_STATUS: '301',
  };
  assert.match(
    livePreimageProblems(
      { ...rendered, vars: promotedVars },
      pin,
      options
    ).join('\n'),
    /unreviewed var CHAT_LEGACY_REDIRECT_STATUS="301"/u
  );

  // Dropping a reviewed app or binding from rendered output must fail.
  const droppedAppVars = {
    ...rendered.vars,
    SUBDOMAIN_REDIRECT_APPS: appList(rendered.vars.SUBDOMAIN_REDIRECT_APPS)
      .filter((entry) => entry !== 'chat')
      .join(','),
  };
  assert.match(
    livePreimageProblems(
      { ...rendered, vars: droppedAppVars },
      pin,
      options
    ).join('\n'),
    /SUBDOMAIN_REDIRECT_APPS misses reviewed app chat/u
  );

  const droppedBinding = rendered.services.filter(
    ({ binding }) => binding !== 'APP_CHAT'
  );
  assert.match(
    livePreimageProblems(
      { ...rendered, services: droppedBinding },
      pin,
      options
    ).join('\n'),
    /missing reviewed binding APP_CHAT=tuturuuu-chat/u
  );
});

test('CLI --check-redirect-preimage passes on the repo pin and fails on drift', (t) => {
  const script = fileURLToPath(
    new URL('./active-app-mounts.mjs', import.meta.url)
  );
  const ok = spawnSync(
    process.execPath,
    [script, '--check-redirect-preimage'],
    {
      encoding: 'utf8',
    }
  );
  assert.equal(ok.status, 0, ok.stderr);

  const dir = mkdtempSync(join(tmpdir(), 'redirect-preimage-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const badPinPath = join(dir, 'preimage.json');
  const badPin = structuredClone(pin);
  badPin.reviewedAdditions.vars.CHAT_LEGACY_REDIRECT_STATUS = '301';
  writeFileSync(badPinPath, JSON.stringify(badPin));
  const fail = spawnSync(
    process.execPath,
    [script, '--check-redirect-preimage', badPinPath],
    { encoding: 'utf8' }
  );
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /CHAT_LEGACY_REDIRECT_STATUS/u);
});

test('renders all four Storefront labels bound to tuturuuu-storefront at 307', () => {
  const rendered = readRedirectConfig(false);
  const apps = appList(rendered.vars.SUBDOMAIN_REDIRECT_APPS);
  for (const label of ['store', 'stores', 'storefronts', 'storefront']) {
    assert.ok(
      apps.includes(label),
      `Missing ${label} in SUBDOMAIN_REDIRECT_APPS`
    );
    assert.equal(
      rendered.vars[`${label.toUpperCase()}_LEGACY_REDIRECT_STATUS`],
      '307',
      `Expected 307 canary status for ${label}`
    );
    assert.deepEqual(
      rendered.services.filter(
        ({ binding }) => binding === `APP_${label.toUpperCase()}`
      ),
      [
        {
          binding: `APP_${label.toUpperCase()}`,
          service: 'tuturuuu-storefront',
        },
      ]
    );
  }
});

test('preimage verification fails closed when reviewedAdditions is null or incomplete', () => {
  const rendered = readRedirectConfig(false);
  for (const bad of [undefined, null, {}, { apps: [] }]) {
    const problems = livePreimageProblems(rendered, pin, { additions: bad });
    assert.match(
      problems.join('\n'),
      /incomplete pin: missing or invalid reviewedAdditions/u
    );
  }
  assert.match(
    livePreimageProblems(rendered, null, {
      additions: pin.reviewedAdditions,
    }).join('\n'),
    /incomplete live preimage pin/u
  );
});

test('CLI --render-redirect validates the exact rendered release against the preimage pin', (t) => {
  const script = fileURLToPath(
    new URL('./active-app-mounts.mjs', import.meta.url)
  );
  const ok = spawnSync(process.execPath, [script, '--render-redirect'], {
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), readRedirectConfig());

  const dir = mkdtempSync(join(tmpdir(), 'redirect-render-pin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const nullAdditionsPin = join(dir, 'null-additions.json');
  writeFileSync(
    nullAdditionsPin,
    JSON.stringify({ ...pin, reviewedAdditions: null })
  );
  const failNull = spawnSync(
    process.execPath,
    [script, '--render-redirect', '--preimage', nullAdditionsPin],
    { encoding: 'utf8' }
  );
  assert.equal(failNull.status, 1);
  assert.match(failNull.stderr, /missing or invalid reviewedAdditions/u);

  const missingPin = join(dir, 'does-not-exist.json');
  const failMissing = spawnSync(
    process.execPath,
    [script, '--render-redirect', '--preimage', missingPin],
    { encoding: 'utf8' }
  );
  assert.equal(failMissing.status, 1);
});

test('malformed pin allowlists throw instead of coercing', () => {
  const rendered = readRedirectConfig(false);
  for (const badAllowlist of [
    123,
    null,
    ['tasks'],
    'tasks,,calendar',
    'tasks,TASKS',
    'tasks,tasks',
    'tasks,../evil',
  ]) {
    const badPin = structuredClone(pin);
    badPin.vars.SUBDOMAIN_REDIRECT_APPS = badAllowlist;
    assert.throws(
      () =>
        livePreimageProblems(rendered, badPin, {
          additions: badPin.reviewedAdditions,
        }),
      /Invalid|Malformed|Duplicate/u
    );
  }
});

function livePayPromotionFixture() {
  const livePin = structuredClone(pin);
  livePin.vars.SUBDOMAIN_REDIRECT_APPS = `${livePin.vars.SUBDOMAIN_REDIRECT_APPS},pay`;
  livePin.vars.PAY_LEGACY_REDIRECT_STATUS = '307';
  livePin.services.push({ binding: 'APP_PAY', service: 'tuturuuu-pay' });
  const rendered = structuredClone(readRedirectConfig(false));
  rendered.vars.PAY_LEGACY_REDIRECT_STATUS = '301';
  const additions = {
    ...structuredClone(pin.reviewedAdditions),
    apps: pin.reviewedAdditions.apps.filter((a) => a !== 'pay'),
    services: pin.reviewedAdditions.services.filter(
      (s) => s.binding !== 'APP_PAY'
    ),
    vars: {
      ...pin.reviewedAdditions.vars,
      PAY_LEGACY_REDIRECT_STATUS: '301',
    },
  };
  return { livePin, rendered, additions };
}

// Promotion authorization is intentionally enforced at two independent sites in
// redirectPreimageProblems:
//   1. The live.vars loop rejects an unverified live 307->301 change with
//      `PAY_LEGACY_REDIRECT_STATUS is "301", live 307` (including when
//      allowUnreviewedAdditions is true and the additions loop does not run).
//   2. The reviewedAdditions.vars loop rejects an unverified live var override
//      with `unauthorised live var override PAY_LEGACY_REDIRECT_STATUS="301" (live "307")`
//      (including when rendered still carries 307 so the live.vars loop passes).
test('redirectPreimageProblems live.vars gate rejects unverified or wrong-app 307->301 promotions', () => {
  const { livePin, rendered, additions } = livePayPromotionFixture();
  const expectedLiveMismatch = 'PAY_LEGACY_REDIRECT_STATUS is "301", live 307';

  for (const verifiedPromotions of [undefined, new Set(['chat'])]) {
    const fullProblems = livePreimageProblems(rendered, livePin, {
      additions,
      ...(verifiedPromotions ? { verifiedPromotions } : {}),
    });
    assert.ok(
      fullProblems.includes(expectedLiveMismatch),
      `expected ${expectedLiveMismatch} in ${JSON.stringify(fullProblems)}`
    );

    // With allowUnreviewedAdditions: true, only the live.vars gate runs.
    const liveOnlyProblems = livePreimageProblems(rendered, livePin, {
      additions,
      allowUnreviewedAdditions: true,
      ...(verifiedPromotions ? { verifiedPromotions } : {}),
    });
    assert.deepEqual(liveOnlyProblems, [expectedLiveMismatch]);
  }
});

test('redirectPreimageProblems reviewedAdditions.vars gate rejects unverified or wrong-app live var overrides', () => {
  const { livePin, rendered, additions } = livePayPromotionFixture();
  const expectedOverrideMismatch =
    'unauthorised live var override PAY_LEGACY_REDIRECT_STATUS="301" (live "307")';

  for (const verifiedPromotions of [undefined, new Set(['chat'])]) {
    const fullProblems = livePreimageProblems(rendered, livePin, {
      additions,
      ...(verifiedPromotions ? { verifiedPromotions } : {}),
    });
    assert.ok(
      fullProblems.includes(expectedOverrideMismatch),
      `expected ${expectedOverrideMismatch} in ${JSON.stringify(fullProblems)}`
    );

    // When rendered still matches live (307), only the additions.vars gate runs.
    const renderedUnchanged = structuredClone(rendered);
    renderedUnchanged.vars.PAY_LEGACY_REDIRECT_STATUS = '307';
    const additionsOnlyProblems = livePreimageProblems(
      renderedUnchanged,
      livePin,
      {
        additions,
        ...(verifiedPromotions ? { verifiedPromotions } : {}),
      }
    );
    assert.deepEqual(additionsOnlyProblems, [expectedOverrideMismatch]);
  }
});

test('redirectPreimageProblems permits verified live 307->301 promotion for the authorized app', () => {
  const { livePin, rendered, additions } = livePayPromotionFixture();

  assert.deepEqual(
    livePreimageProblems(rendered, livePin, {
      additions,
      verifiedPromotions: new Set(['pay']),
    }),
    []
  );
});

test('noncanonical *_LEGACY_REDIRECT_STATUS keys fail closed in live pin, reviewedAdditions, and rendered vars', () => {
  const rendered = readRedirectConfig(false);
  for (const badKey of [
    'pay_LEGACY_REDIRECT_STATUS',
    'PAY_legacy_redirect_status',
    'Pay_LEGACY_REDIRECT_STATUS',
    'PAY__LEGACY_REDIRECT_STATUS',
  ]) {
    const badLive = structuredClone(pin);
    badLive.vars[badKey] = '307';
    assert.throws(
      () =>
        livePreimageProblems(rendered, badLive, {
          additions: badLive.reviewedAdditions,
        }),
      /Noncanonical legacy redirect status key/u
    );

    const badAdditions = structuredClone(pin.reviewedAdditions);
    badAdditions.vars[badKey] = '307';
    assert.throws(
      () =>
        livePreimageProblems(rendered, pin, {
          additions: badAdditions,
        }),
      /Noncanonical legacy redirect status key/u
    );

    const badRendered = structuredClone(rendered);
    badRendered.vars[badKey] = '307';
    assert.throws(
      () =>
        livePreimageProblems(badRendered, pin, {
          additions: pin.reviewedAdditions,
        }),
      /Noncanonical legacy redirect status key/u
    );
  }
});

test('redirect var keys with trailing spaces, whitespace or control characters fail closed', () => {
  const rendered = readRedirectConfig(false);
  for (const badKey of [
    'PAY_LEGACY_REDIRECT_STATUS ',
    ' PAY_LEGACY_REDIRECT_STATUS',
    'pay_legacy_redirect_status ',
    'PAY_LEGACY_REDIRECT_STATUS\n',
    'PAY_LEGACY_REDIRECT_STATUS\u0000',
    'SHARED_HOST ',
    'EXTRA\tVAR',
    'EXTRA\u0007VAR',
    'EXTRA\u200CVAR',
    'EXTRA\uFEFFVAR',
    '\uFEFFPAY_LEGACY_REDIRECT_STATUS',
    'PAY_LEGACY_REDIRECT_STATUS\u200C',
  ]) {
    const badLive = structuredClone(pin);
    badLive.vars[badKey] = '301';
    assert.throws(
      () =>
        livePreimageProblems(rendered, badLive, {
          additions: badLive.reviewedAdditions,
        }),
      /whitespace or control characters|Noncanonical legacy redirect status key/u
    );

    const badAdditions = structuredClone(pin.reviewedAdditions);
    badAdditions.vars[badKey] = '301';
    const badRendered = structuredClone(rendered);
    badRendered.vars[badKey] = '301';
    assert.throws(
      () =>
        livePreimageProblems(badRendered, pin, {
          additions: badAdditions,
        }),
      /whitespace or control characters|Noncanonical legacy redirect status key/u
    );

    assert.throws(
      () =>
        livePreimageProblems(rendered, pin, {
          additions: badAdditions,
        }),
      /whitespace or control characters|Noncanonical legacy redirect status key/u
    );
  }
});
