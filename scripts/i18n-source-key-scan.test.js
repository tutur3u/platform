const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  checkAppSourceKeys,
  scanSourceKeys,
} = require('./i18n-source-key-scan');

function createProject(t) {
  const projectRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'i18n-source-key-scan-')
  );
  t.after(() => {
    fs.rmSync(projectRoot, { force: true, recursive: true });
  });
  return projectRoot;
}

function writeFile(projectRoot, relativePath, content) {
  const filePath = path.join(projectRoot, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function writeJson(projectRoot, relativePath, value) {
  writeFile(projectRoot, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

test('scanSourceKeys captures bare and namespaced translators in the same file', (t) => {
  const projectRoot = createProject(t);
  writeFile(
    projectRoot,
    'packages/ui/src/sample.tsx',
    `
      import { useTranslations } from 'next-intl';

      export function Sample() {
        const t = useTranslations();
        const settingsT = useTranslations('settings.finance');
        return (
          <>
            {t('ws-invoices.prepaid_months')}
            {settingsT('transaction_defaults_badge')}
          </>
        );
      }
    `
  );

  assert.deepEqual(scanSourceKeys(projectRoot, 'packages/ui/src'), [
    {
      file: 'packages/ui/src/sample.tsx',
      key: 'ws-invoices.prepaid_months',
      namespace: '',
    },
    {
      file: 'packages/ui/src/sample.tsx',
      key: 'transaction_defaults_badge',
      namespace: 'settings.finance',
    },
  ]);
});

test('scanSourceKeys captures static conditional keys without option fallback strings', (t) => {
  const projectRoot = createProject(t);
  writeFile(
    projectRoot,
    'packages/ui/src/conditional.tsx',
    `
      import { useTranslations } from 'next-intl';

      export function Conditional({ isRange }: { isRange: boolean }) {
        const t = useTranslations();
        return (
          <>
            {t(
              isRange
                ? 'ws-invoices.some_groups_unpaid_for_range'
                : 'ws-invoices.some_groups_unpaid_for_month'
            )}
            {t('ws-invoices.combined_attendance_for_month', {
              count: 2,
              default: 'Combined fallback should not be reported',
            })}
          </>
        );
      }
    `
  );

  assert.deepEqual(scanSourceKeys(projectRoot, 'packages/ui/src'), [
    {
      file: 'packages/ui/src/conditional.tsx',
      key: 'ws-invoices.some_groups_unpaid_for_range',
      namespace: '',
    },
    {
      file: 'packages/ui/src/conditional.tsx',
      key: 'ws-invoices.some_groups_unpaid_for_month',
      namespace: '',
    },
    {
      file: 'packages/ui/src/conditional.tsx',
      key: 'ws-invoices.combined_attendance_for_month',
      namespace: '',
    },
  ]);
});

test('scanSourceKeys follows same-file translator props passed by name', (t) => {
  const projectRoot = createProject(t);
  writeFile(
    projectRoot,
    'packages/ui/src/forwarded.tsx',
    `
      import { useTranslations } from 'next-intl';

      function GroupRow({ t }: { t: (key: string) => string }) {
        return (
          <>
            {t('ws-invoices.last_payment')}
            {t('ws-invoices.status_expired')}
          </>
        );
      }

      function StatusBadge() {
        const t = useTranslations('status');
        return t('active');
      }

      export function SubscriptionGroupSelector() {
        const t = useTranslations();
        return (
          <>
            <GroupRow t={t as (key: string) => string} />
            <StatusBadge />
          </>
        );
      }
    `
  );

  assert.deepEqual(scanSourceKeys(projectRoot, 'packages/ui/src'), [
    {
      file: 'packages/ui/src/forwarded.tsx',
      key: 'active',
      namespace: 'status',
    },
    {
      file: 'packages/ui/src/forwarded.tsx',
      key: 'ws-invoices.last_payment',
      namespace: '',
    },
    {
      file: 'packages/ui/src/forwarded.tsx',
      key: 'ws-invoices.status_expired',
      namespace: '',
    },
  ]);
});

test('scanSourceKeys captures typed translator helper parameters', (t) => {
  const projectRoot = createProject(t);
  writeFile(
    projectRoot,
    'packages/ui/src/labels.ts',
    `
      export function getLabels(
        mode: 'workspace' | 'project',
        t: (key: string) => string
      ) {
        return {
          empty: mode === 'workspace'
            ? t('ws-members.no_roles_found')
            : t('external-projects.no_roles_found'),
        };
      }
    `
  );

  assert.deepEqual(
    scanSourceKeys(projectRoot, 'packages/ui/src', {
      includeTranslatorParameters: true,
    }),
    [
      {
        file: 'packages/ui/src/labels.ts',
        key: 'ws-members.no_roles_found',
        namespace: '',
      },
      {
        file: 'packages/ui/src/labels.ts',
        key: 'external-projects.no_roles_found',
        namespace: '',
      },
    ]
  );
});

test('checkAppSourceKeys follows a namespaced translator into a typed helper', (t) => {
  const projectRoot = createProject(t);
  writeJson(projectRoot, 'apps/contacts/messages/en.json', {
    'user-data-table': {},
  });
  writeFile(
    projectRoot,
    'apps/contacts/src/user-details.tsx',
    `
      import { getTranslations } from 'next-intl/server';

      export async function UserDetails() {
        const t = await getTranslations('user-data-table');
        return buildMetrics({ t });
      }

      function buildMetrics({
        t,
      }: {
        t: Awaited<ReturnType<typeof getTranslations>>;
      }) {
        return t('metric_groups');
      }
    `
  );

  const failures = checkAppSourceKeys({
    rootDir: projectRoot,
  });

  assert.equal(failures.length, 1);
  assert.deepEqual(
    failures[0].missing.map(({ namespace, key }) => `${namespace}.${key}`),
    ['user-data-table.metric_groups']
  );
});

test('checkAppSourceKeys does not use shared package key exceptions for local app source', (t) => {
  const projectRoot = createProject(t);
  writeJson(projectRoot, 'apps/finance/messages/en.json', {
    settings: {
      finance: {},
    },
  });
  writeFile(
    projectRoot,
    'apps/finance/src/settings.tsx',
    `
      import { useTranslations } from 'next-intl';

      export function Settings() {
        const t = useTranslations('settings.finance');
        return t('transaction_defaults_badge');
      }
    `
  );

  const failures = checkAppSourceKeys({
    exceptions: {
      keyExceptions: {
        'apps/finance': ['settings.*'],
      },
    },
    rootDir: projectRoot,
  });

  assert.equal(failures.length, 1);
  assert.equal(failures[0].appDir, 'apps/finance');
  assert.deepEqual(
    failures[0].missing.map(({ namespace, key }) => `${namespace}.${key}`),
    ['settings.finance.transaction_defaults_badge']
  );

  assert.deepEqual(
    checkAppSourceKeys({
      exceptions: {
        appSourceKeyExceptions: {
          'apps/finance': ['settings.finance.transaction_defaults_badge'],
        },
      },
      rootDir: projectRoot,
    }),
    []
  );
});

test('checkAppSourceKeys reads the shell namespaces an app serves', (t) => {
  const projectRoot = createProject(t);
  writeJson(projectRoot, 'apps/office/messages/en.json', { office: {} });
  writeJson(
    projectRoot,
    'apps/office/src/i18n/shell-messages/en.common-1.json',
    {
      saved: 'Saved',
    }
  );
  writeJson(
    projectRoot,
    'apps/office/src/i18n/shell-messages/vi.common-1.json',
    {
      missing: 'Only in Vietnamese',
    }
  );
  writeFile(
    projectRoot,
    'apps/office/src/status.tsx',
    `
      import { useTranslations } from 'next-intl';

      export function Status() {
        const t = useTranslations();
        return [t('common.saved'), t('common.missing')].join(' ');
      }
    `
  );

  assert.deepEqual(
    checkAppSourceKeys({ rootDir: projectRoot }).map(({ missing }) =>
      missing.map(({ key }) => key)
    ),
    [['common.missing']]
  );
});
