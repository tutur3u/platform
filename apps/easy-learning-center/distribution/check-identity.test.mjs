// node --test apps/easy-learning-center/distribution/check-identity.test.mjs
// Each mutation must be caught, so the guard can actually fail.
import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkIdentity } from './check-identity.mjs';

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const copied = [
  'distribution/identity.json',
  'ios/Runner.xcodeproj/project.pbxproj',
  'ios/Runner.xcodeproj/xcshareddata/xcschemes/Runner.xcscheme',
  'ios/Runner.xcodeproj/xcshareddata/xcschemes/staging.xcscheme',
  'ios/Runner.xcodeproj/xcshareddata/xcschemes/production.xcscheme',
  'ios/Runner/Info.plist',
  'ios/Flutter/Release.xcconfig',
  'ios/.gitignore',
  'android/app/build.gradle.kts',
  'android/app/src/main/AndroidManifest.xml',
];

function withFixture(mutate) {
  const root = mkdtempSync(join(tmpdir(), 'easy-identity-'));
  try {
    for (const rel of copied) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      cpSync(join(appRoot, rel), join(root, rel));
    }
    if (mutate) {
      const [rel, from, to] = mutate;
      const text = readFileSync(join(root, rel), 'utf8');
      assert.ok(text.includes(from), `fixture lacks ${from}`);
      writeFileSync(join(root, rel), text.replace(from, to));
    }
    return checkIdentity(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const pbx = 'ios/Runner.xcodeproj/project.pbxproj';
const gradle = 'android/app/build.gradle.kts';

test('committed tree passes', () => {
  assert.deepEqual(withFixture(), []);
});

const mutations = {
  'staging config carries the production bundle id': [
    pbx,
    'PRODUCT_BUNDLE_IDENTIFIER = com.tuturuuu.partner.easylearningcenter.stg;',
    'PRODUCT_BUNDLE_IDENTIFIER = com.tuturuuu.partner.easylearningcenter;',
  ],
  'development config carries the production bundle id': [
    pbx,
    'PRODUCT_BUNDLE_IDENTIFIER = com.tuturuuu.partner.easylearningcenter.dev;',
    'PRODUCT_BUNDLE_IDENTIFIER = com.tuturuuu.partner.easylearningcenter;',
  ],
  'a team id is committed': [
    pbx,
    'INFOPLIST_FILE = Runner/Info.plist;',
    'DEVELOPMENT_TEAM = ABCDE12345;\n\t\t\t\tINFOPLIST_FILE = Runner/Info.plist;',
  ],
  'staging scheme archives with a production config': [
    'ios/Runner.xcodeproj/xcshareddata/xcschemes/staging.xcscheme',
    'buildConfiguration = "Release-staging"',
    'buildConfiguration = "Release-production"',
  ],
  'Info.plist hard-codes a display name': [
    'ios/Runner/Info.plist',
    '<string>$(APP_DISPLAY_NAME)</string>',
    '<string>Some Name</string>',
  ],
  'store signing include removed': [
    'ios/Flutter/Release.xcconfig',
    '#include? "StoreSigning.xcconfig"',
    '',
  ],
  'release falls back to the debug key': [
    gradle,
    '                null\n',
    '                signingConfigs.getByName("debug")\n',
  ],
  'key.properties fallback added': [
    gradle,
    'val easySigningEnv',
    'val legacy = rootProject.file("key.properties")\nval easySigningEnv',
  ],
  'fail-closed guard removed': [
    gradle,
    'throw GradleException(',
    'logger.warn(',
  ],
  'staging suffix dropped': [
    gradle,
    'applicationIdSuffix = ".stg"',
    'applicationIdSuffix = ""',
  ],
  'flavor sets its own signing': [
    gradle,
    'applicationIdSuffix = ".dev"',
    'applicationIdSuffix = ".dev"\n            signingConfig = null',
  ],
  'Android label hard-coded': [
    'android/app/src/main/AndroidManifest.xml',
    'android:label="${appName}"',
    'android:label="Some Name"',
  ],
};

for (const [name, mutation] of Object.entries(mutations)) {
  test(`rejects: ${name}`, () => {
    assert.notDeepEqual(withFixture(mutation), []);
  });
}

test('staging template supplies every value a release build requires', () => {
  const env = readFileSync(join(appRoot, 'lib/config/env.dart'), 'utf8');
  const body = env.slice(env.indexOf('static List<String> missingFor({'));
  const required = [...body.matchAll(/^\s*(?:if .*)?'([A-Z_]+)',$/gm)].map(
    ([, name]) => name
  );
  assert.equal(required.length, 5);
  const template = readFileSync(
    join(appRoot, 'distribution/ci/easy-ios-staging-testflight.yaml'),
    'utf8'
  );
  for (const name of required) {
    const define = template.match(
      new RegExp(`--dart-define=${name}="\\$(EASY_STG_[A-Z_]+)"`)
    );
    assert.ok(define, `${name} is not passed to the build`);
    // Declared for the check and the build, and listed as required.
    const declared = template.split(
      `${define[1]}: \${{ vars.${define[1]} }}`
    ).length;
    assert.equal(declared, 3, `${define[1]} is not in both steps`);
    const requiredNames = template.match(/for name in ([\s\S]*?); do/)[1];
    assert.ok(requiredNames.split(/[\s\\]+/).includes(define[1]));
  }
});
