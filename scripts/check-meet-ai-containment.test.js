const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const {
  CONTAINMENT_IN_FORCE,
  containmentErrors,
  configFiles,
} = require('./check-meet-ai-containment');
test('the transcription kill switch is lifted with exact "false" defaults that still fail closed on a typo', () => {
  assert.equal(
    CONTAINMENT_IN_FORCE,
    false,
    'CONTAINMENT_IN_FORCE is false once the Stop consent fence ships; a contained MEET_AI_RELEASE still forces MEET_AI_DISABLED "true" at deploy'
  );
  const files = configFiles();
  assert.ok(files.some((file) => file.startsWith('apps/meet/')));
  assert.ok(files.some((file) => file.startsWith('apps/meet-realtime/')));
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.match(
      source,
      /MEET_AI_DISABLED['"]?\s*:\s*['"]false['"]/,
      `${file} must default MEET_AI_DISABLED to "false"`
    );
    assert.deepEqual(containmentErrors(source, file, false), [], file);
    // Re-imposing containment must flag every lifted config.
    assert.ok(containmentErrors(source, file, true).length > 0, file);
    assert.ok(
      containmentErrors(
        source.replace(
          /MEET_AI_DISABLED(['"]?\s*:\s*['"])false(['"])/g,
          'MEET_AI_DISABLED$1False$2'
        ),
        file,
        false
      ).length > 0,
      `${file} must fail when MEET_AI_DISABLED is not exactly "true" or "false"`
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
