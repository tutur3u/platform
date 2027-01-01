/** Puts the judged run into words, and says whether it failed as it should. */

const WITHOUT_PROTECTION = [
  'two-accounts',
  'own-list',
  'redirect',
  'already-cached',
  'answer-on-phone',
];

/**
 * The lines that fail without the app's protection, and no others. On Android
 * the cache that then answers is a fault of its own; on iPhone it always
 * answers an unprotected request, so there the run proves nothing without it.
 */
export const EXPECTED = {
  android: [...WITHOUT_PROTECTION, 'shared-cache', 'control-on-phone'],
  ios: WITHOUT_PROTECTION,
};

const CONTROL = {
  android:
    'The server counted two unprotected requests, and the search found the planted text.',
  ios: 'The unprotected request got the other account’s answer, as expected.',
};

export function conclude({ platform, commit, removed, judged }) {
  const { problems, unproven, failed } = judged;
  const details = [
    ...problems.map((text) => `- Wrong: ${text}`),
    ...unproven.map((text) => `- Proves nothing: ${text}`),
  ];
  const say = (outcome, lines) => ({
    failed: outcome !== 'passed',
    summary: [
      `### Request check on ${platform}: ${outcome}`,
      '',
      `- Commit: ${commit}`,
      ...removed.map((text) => `- Removed: \`${text}\``),
      ...lines,
      '',
    ].join('\n'),
  });

  if (failed.includes('no-report')) return say('did not finish', details);
  if (removed.length === 0)
    return failed.length > 0
      ? say('failed', details)
      : say('passed', [
          '- Each account got its own answer from the server.',
          '- No answer stayed on the phone, and the redirect was refused.',
          `- ${CONTROL[platform]}`,
        ]);

  const expected = EXPECTED[platform];
  const missing = expected.filter((name) => !failed.includes(name));
  const others = failed.filter((name) => !expected.includes(name));
  if (missing.length + others.length === 0)
    return say('failed as expected', [
      `- Fails as expected: ${expected.join(', ')}`,
      ...details,
    ]);
  return say('not the expected failure', [
    ...(missing.length > 0 ? [`- Did not fail: ${missing.join(', ')}`] : []),
    ...(others.length > 0 ? [`- Failed as well: ${others.join(', ')}`] : []),
    ...details,
  ]);
}
