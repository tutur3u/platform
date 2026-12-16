const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const {
  CONTAINMENT_IN_FORCE,
  containmentErrors,
  configFiles,
} = require('./check-meet-ai-containment');
test('transcription kill switch stays active and fails closed in production configs', () => {
  assert.equal(
    CONTAINMENT_IN_FORCE,
    true,
    'CONTAINMENT_IN_FORCE must stay true while the Meet transcription consent incident is open'
  );
  const files = configFiles();
  assert.ok(files.some((file) => file.startsWith('apps/meet/')));
  assert.ok(files.some((file) => file.startsWith('apps/meet-realtime/')));
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.deepEqual(containmentErrors(source, file, true), [], file);
    assert.ok(
      containmentErrors(
        source.replace(
          /MEET_AI_DISABLED(['"]?\s*:\s*['"])true(['"])/g,
          'MEET_AI_DISABLED$1false$2'
        ),
        file,
        true
      ).length > 0,
      `${file} must fail containment if MEET_AI_DISABLED defaults to false`
    );
  }
});
test('every checked-in Meet deploy config retains SR-919 pins', () => {
  for (const file of configFiles())
    assert.deepEqual(
      containmentErrors(readFileSync(file, 'utf8'), file),
      [],
      file
    );
});
const required = {
  required: [
    'MEET_AI_DISABLED_WORKSPACE_IDS',
    'MEET_AI_PROTECTED_WORKSPACE_IDS',
  ],
};
test('the lifted kill switch accepts exactly "false" with every other pin', () => {
  assert.deepEqual(
    containmentErrors(
      JSON.stringify({
        vars: { MEET_AI_DISABLED: 'false' },
        secrets: required,
      }),
      'meet.jsonc',
      false
    ),
    []
  );
  for (const MEET_AI_DISABLED of ['0', 'FALSE', '', ' false', undefined])
    assert.ok(
      containmentErrors(
        JSON.stringify({
          vars: { MEET_AI_DISABLED },
          secrets: required,
        }),
        'meet.jsonc',
        false
      ).length,
      String(MEET_AI_DISABLED)
    );
});
test('containment in force still requires the kill switch', () => {
  assert.ok(
    containmentErrors(
      JSON.stringify({
        vars: { MEET_AI_DISABLED: 'false' },
        secrets: required,
      }),
      'meet.jsonc',
      true
    ).length
  );
});
for (const vars of [{}, { MEET_AI_DISABLED: true }]) {
  test(`rejects containment regression ${JSON.stringify(vars)}`, () => {
    assert.ok(
      containmentErrors(
        JSON.stringify({
          vars,
          secrets: {
            required: [
              'MEET_AI_DISABLED_WORKSPACE_IDS',
              'MEET_AI_PROTECTED_WORKSPACE_IDS',
            ],
          },
        }),
        'wrangler.jsonc'
      ).length
    );
  });
}
test('rejects missing required secrets', () => {
  assert.ok(
    containmentErrors(
      JSON.stringify({
        vars: { MEET_AI_DISABLED: 'true' },
        secrets: { required: [] },
      }),
      'wrangler.jsonc'
    ).length
  );
});
test('catches TypeScript config regressions without evaluating code', () => {
  assert.ok(
    containmentErrors(
      "export default defineConfig({cloudflare:{vars:{MEET_AI_DISABLED:'false'}, secrets:{required:[]}}})",
      'void.config.ts'
    ).length
  );
});

test('rejects opaque TypeScript vars', () => {
  const config = (vars) =>
    `export default defineConfig({name:'tuturuuu-meet',vars:{MEET_AI_DISABLED:'true',${vars}},secrets:{required:['MEET_AI_DISABLED_WORKSPACE_IDS','MEET_AI_PROTECTED_WORKSPACE_IDS']}})`;
  assert.deepEqual(
    containmentErrors(config("OTHER:'x'"), 'void.config.ts'),
    []
  );
  assert.ok(containmentErrors(config('...extraVars'), 'void.config.ts').length);
});
