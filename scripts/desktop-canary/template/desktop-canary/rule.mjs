/**
 * The two apps that this folder makes, and no other. The second one opens only
 * a copy of somebody's Lumen for a trial, so that the first never holds one.
 */
export const APPS = {
  'com.tuturuuu.desktop.canary': {
    product: 'Tuturuuu (Canary)',
    data: 'Tuturuuu Canary',
    browser: 'TuturuuuDesktopCanary',
    bar: { en: 'Private test version', vi: 'Bản thử riêng' },
    first: {
      en: 'This is a private test version.',
      vi: 'Đây là bản thử riêng.',
    },
  },
  'com.tuturuuu.desktop.canary.trial': {
    product: 'Tuturuuu (Trial copy)',
    data: 'Tuturuuu Canary Trial',
    browser: 'TuturuuuDesktopCanaryTrial',
    bar: { en: 'Trial copy', vi: 'Bản sao dùng thử' },
    first: {
      en: 'This app holds a trial copy of Lumen.',
      vi: 'Ứng dụng này chứa bản sao dùng thử của Lumen.',
    },
  },
};
export const [CANARY, TRIAL] = Object.keys(APPS);

/**
 * A switch that is off in the source and on in Canary. One of them is for the
 * screens of people who work here. The server decides who sees those.
 */
export const switchOn = (name) => [
  `export const ${name}: boolean = false;`,
  `export const ${name}: boolean = true;`,
];

/**
 * The name that the engine inside is signed with. `make.mjs` compares it. macOS
 * ties a key to it, so an engine from before this app could save keys has
 * another name, and so has the app for a trial, which never holds one.
 */
export const engineOf = (id) => `${id}.${id === CANARY ? 'engine' : 'lumen'}`;

const ENGINE_OF_CANARY = 'com.tuturuuu.desktop.canary.engine';

/** Only this one name may hold a key, whatever another part of the build says. */
export function assertMayHoldKeys(name) {
  if (name !== ENGINE_OF_CANARY)
    throw new Error('An engine with this name never holds a key');
}

/** The same for macOS's yes to the microphone, which the whole app gets. */
export function assertMayListen(name) {
  if (name !== ENGINE_OF_CANARY)
    throw new Error('No app with this engine uses the microphone for Lumen');
}

/** The whole rule for one name, as the finished app has to ask it. */
export const demand = (name) =>
  [
    'anchor apple generic',
    `identifier "${name}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
  ].join(' and ');

/** Require Developer ID signatures for both the app and its embedded engine. */
export const ruleFor = (id) => [
  [
    `/** Apple's chain, a Developer ID certificate, our team and this app. */
const OURS = [
  'anchor apple generic',
  \`identifier "\${BUNDLE_ID}"\`,
  'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
  'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
  'certificate leaf[subject.OU] = "8H6TTBD6T8"',
].join(' and ');
`,
    `/** Apple's chain, its Developer ID certificate, our team and this name. */
const signedAs = (name: string) =>
  [
    'anchor apple generic',
    \`identifier "\${name}"\`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
  ].join(' and ');
const OURS = signedAs('${id}');
const ENGINE = signedAs('${engineOf(id)}');
`,
  ],
  [
    `    await ask('/usr/bin/codesign', check);
    return null;
`,
    `    await ask('/usr/bin/codesign', check);
    const engine = join(bundle, 'Contents/Resources/lumen/lumen');
    const inside = ['--verify', '--strict', '-R', \`=\${ENGINE}\`, engine];
    await ask('/usr/bin/codesign', inside);
    return null;
`,
  ],
  ["import { BUNDLE_ID } from '../config.ts';\n", ''],
];
