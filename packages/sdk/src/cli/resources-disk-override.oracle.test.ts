import {
  configureOracles,
  differs,
  oracleProperty,
  pass,
} from '@tanstack/oracles';
import fc from 'fast-check';
import { sanitizeBlockedOverrideField } from './resources-disk-override';

/** Independent character-by-character model without any RegExp. */
function modelSanitize(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === '|') out += '\\u007c';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\n') out += '\\n';
    else out += ch;
  }
  return out;
}

configureOracles({
  registry: ['resources-disk-override.audit-field-sanitizer'],
});

oracleProperty({
  id: 'resources-disk-override.audit-field-sanitizer',
  owns: ['src/cli/resources-disk-override.ts#sanitizeBlockedOverrideField'],
  law: {
    statement:
      'sanitizeBlockedOverrideField escapes every occurrence of "|", CR, and LF into "\\u007c", "\\r", and "\\n" while leaving every other code unit untouched, so no audit field can break pipe-delimited single-line log structure.',
    authority:
      'Single-line pipe-delimited disk override audit log integrity (CWE-116)',
    limits:
      'Covers the field sanitizer; file ownership and append permissions are tested in resources-disk-override.test.ts.',
  },
  histories: {
    arbitrary: fc.string({
      unit: fc.oneof(
        fc.constantFrom('|', '\r', '\n'),
        fc.string({ unit: 'binary-ascii', minLength: 1, maxLength: 1 })
      ),
      maxLength: 60,
    }),
    runs: 250,
    fixedSeeds: [20261206],
    states: ['has-delimiters', 'clean-passthrough'],
    constructed: [
      {
        name: 'multiple pipes and line breaks',
        enters: ['has-delimiters'],
        build: () => '/tmp/a|b|c\r\nd|e\nf',
      },
      {
        name: 'clean path passthrough',
        enters: ['clean-passthrough'],
        build: () => '/home/user/workspace/platform',
      },
    ],
  },
  model: (plan) => modelSanitize(plan),
  driver: (plan, observe) => {
    const output = sanitizeBlockedOverrideField(plan);
    const hasDelimiters =
      plan.includes('|') || plan.includes('\r') || plan.includes('\n');
    observe('reach', hasDelimiters ? 'has-delimiters' : 'clean-passthrough');
    observe('output', output);
  },
  check: (_plan, observations, expected) => {
    const actual = observations.find((o) => o.checkpoint === 'output')?.value;
    return differs('output', 'audit-field-sanitizer', actual, expected) ?? pass;
  },
  calibrations: [
    {
      name: 'rejects unescaped second pipe delimiter',
      law: 'audit-field-sanitizer',
      history: { constructed: 'multiple pipes and line breaks' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'output'
            ? { checkpoint: 'output', value: '/tmp/a\\u007cb|c\\r\\nd|e\\nf' }
            : obs
        ),
    },
  ],
});
