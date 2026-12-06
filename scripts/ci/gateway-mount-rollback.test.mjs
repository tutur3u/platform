import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJsonc } from '../active-app-mounts.mjs';
import {
  rollbackGatewayMount,
  serviceLinePattern,
} from './gateway-mount-rollback.mjs';

const source = `{
  "name": "tuturuuu-gateway",
  "vars": {
    "GATEWAY_MOUNTED_PATHS": "/drive,/drive/*,/chat,/chat/*,/cms,/cms/*"
  },
  "secrets": {"required": ["GATEWAY_SECRET"]},
  "services": [
    { "binding": "MOUNT_DRIVE", "service": "tuturuuu-drive" },
    { "binding": "MOUNT_CHAT", "service": "tuturuuu-chat" },
    { "binding": "MOUNT_CMS", "service": "tuturuuu-cms" },
  ],
}`;
const text = (name, value) => ({ type: 'plain_text', name, text: value });
const service = (name, target) => ({ type: 'service', name, service: target });
const livePaths = text(
  'GATEWAY_MOUNTED_PATHS',
  '/drive,/drive/*,/chat,/chat/*'
);
const chat = service('MOUNT_CHAT', 'tuturuuu-chat');
const snapshot = {
  success: true,
  result: {
    versionId: '00000001-0000-4000-8000-000000000000',
    deploymentId: '00000002-0000-4000-8000-000000000000',
    bindings: [
      livePaths,
      text('WEB_ORIGIN', 'https://web.example.com'),
      text('MARKETING_ORIGIN', 'https://marketing.example.com'),
      text('GATEWAY_WEB_FAMILIES', ''),
      text('GATEWAY_MODE', 'active'),
      text('LIVE_ONLY', 'preserve-me'),
      { type: 'secret_text', name: 'GATEWAY_SECRET' },
      service('MOUNT_DRIVE', 'tuturuuu-drive'),
      chat,
      { ...service('CUSTOM_UPSTREAM', 'custom-worker'), entrypoint: 'Custom' },
    ],
  },
};
const input = { source, snapshot, app: 'drive', families: { families: [] } };

test('rolls back Drive from the latest serving gateway and leaves Chat live', () => {
  const result = rollbackGatewayMount(input);
  const committed = parseJsonc(result.sourceConfig);
  assert.equal(
    committed.vars.GATEWAY_MOUNTED_PATHS,
    '/chat,/chat/*,/cms,/cms/*'
  );
  assert.deepEqual(
    committed.services.map(({ binding }) => binding),
    ['MOUNT_CHAT', 'MOUNT_CMS']
  );
  assert.equal(result.deployConfig.vars.GATEWAY_MOUNTED_PATHS, '/chat,/chat/*');
  assert.equal(result.deployConfig.vars.LIVE_ONLY, 'preserve-me');
  assert.deepEqual(result.deployConfig.services, [
    {
      binding: 'CUSTOM_UPSTREAM',
      service: 'custom-worker',
      entrypoint: 'Custom',
    },
    { binding: chat.name, service: chat.service },
  ]);
  assert.deepEqual(result.deployConfig.secrets, {
    required: ['GATEWAY_SECRET'],
  });
  assert.equal(result.serving.versionId, snapshot.result.versionId);
  assert.equal(result.serving.deploymentId, snapshot.result.deploymentId);
});

test('refuses an unconfirmed serving version, incomplete mount or missing secret', () => {
  const withBindings = (bindings) => ({
    ...input,
    snapshot: { ...snapshot, result: { ...snapshot.result, bindings } },
  });
  const live = snapshot.result.bindings;
  assert.throws(
    () =>
      rollbackGatewayMount({
        ...input,
        snapshot: { success: true, result: { bindings: live } },
      }),
    /serving version ID/u
  );
  assert.throws(
    () => rollbackGatewayMount(withBindings(live.slice(1))),
    /not live/u
  );
  assert.throws(
    () =>
      rollbackGatewayMount(
        withBindings(live.filter(({ name }) => name !== 'GATEWAY_SECRET'))
      ),
    /secret GATEWAY_SECRET is missing/u
  );
});

test('qualification selects the upload that preserves another service environment', () => {
  const update = (environment) => ({
    ...input,
    snapshot: {
      ...snapshot,
      result: {
        ...snapshot.result,
        bindings: snapshot.result.bindings.map((binding) =>
          binding.name === 'CUSTOM_UPSTREAM'
            ? { ...binding, environment }
            : binding
        ),
      },
    },
  });
  const result = rollbackGatewayMount(update('blue'));
  assert.equal(result.uploadMode, 'version-config');
  assert.equal(
    result.deployConfig.services.find(
      ({ binding }) => binding === 'CUSTOM_UPSTREAM'
    ).environment,
    'blue'
  );
  assert.throws(
    () => rollbackGatewayMount(update('../other')),
    /invalid service environment/i
  );
});

test('the binding-line pattern matches the binding name literally', () => {
  const line = (binding) =>
    `    { "binding": "${binding}", "service": "tuturuuu-x" },\n`;
  assert.match(line('MOUNT_A.B'), serviceLinePattern('MOUNT_A.B'));
  assert.doesNotMatch(line('MOUNT_AxB'), serviceLinePattern('MOUNT_A.B'));
  assert.doesNotMatch(line('MOUNT_AAAA'), serviceLinePattern('MOUNT_A+'));
  assert.match(line('MOUNT_(A|B)'), serviceLinePattern('MOUNT_(A|B)'));
  assert.doesNotMatch(line('MOUNT_A'), serviceLinePattern('MOUNT_(A|B)'));
  assert.match(line('MOUNT_A-B'), serviceLinePattern('MOUNT_A-B'));
  assert.doesNotMatch(line('MOUNT_A_B'), serviceLinePattern('MOUNT_A-B'));
  assert.doesNotMatch(line('MOUNT_AB'), serviceLinePattern('MOUNT_A-B'));
});

const SWITCH = 'RESEARCH_ROUTING_ENABLED';
const rollbackWithSwitch = ({ committedValue, liveValue }) =>
  rollbackGatewayMount({
    ...input,
    source:
      committedValue === undefined
        ? source
        : source.replace(
            '"GATEWAY_MOUNTED_PATHS": "/drive,/drive/*,/chat,/chat/*,/cms,/cms/*"',
            `"GATEWAY_MOUNTED_PATHS": "/drive,/drive/*,/chat,/chat/*,/cms,/cms/*",\n    "${SWITCH}": "${committedValue}"`
          ),
    snapshot: {
      ...snapshot,
      result: {
        ...snapshot.result,
        bindings: [
          ...snapshot.result.bindings,
          ...(liveValue === undefined ? [] : [text(SWITCH, liveValue)]),
        ],
      },
    },
  });

test('rollback keeps a committed routing switch that matches the serving value', () => {
  const result = rollbackWithSwitch({
    committedValue: 'false',
    liveValue: 'false',
  });
  assert.equal(parseJsonc(result.sourceConfig).vars[SWITCH], 'false');
  assert.equal(result.deployConfig.vars[SWITCH], 'false');
  assert.equal(result.deployConfig.vars.LIVE_ONLY, 'preserve-me');
  assert.equal(result.deployConfig.vars.GATEWAY_MOUNTED_PATHS, '/chat,/chat/*');
});

test('rollback deploys the committed routing switch over a serving override', () => {
  const result = rollbackWithSwitch({
    committedValue: 'false',
    liveValue: 'true',
  });
  assert.equal(result.deployConfig.vars[SWITCH], 'false');
  assert.equal(result.deployConfig.vars.LIVE_ONLY, 'preserve-me');
});

test('rollback drops a serving routing switch that is not committed', () => {
  const result = rollbackWithSwitch({ liveValue: 'true' });
  assert.equal(Object.hasOwn(result.deployConfig.vars, SWITCH), false);
  assert.equal(result.deployConfig.vars.LIVE_ONLY, 'preserve-me');
});
