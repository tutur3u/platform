#!/usr/bin/env node
// Static distribution identity check for apps/easy-learning-center.
// Offline and read only. Usage: node distribution/check-identity.mjs [appRoot]
// Exits 1 with one line per violation.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkIdentity(appRoot) {
  const read = (rel) => readFileSync(join(appRoot, rel), 'utf8');
  const problems = [];
  const identity = JSON.parse(read('distribution/identity.json'));
  const base = identity.baseId;
  if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(base)) {
    problems.push(`baseId is not a reverse-DNS identifier: ${base}`);
  }

  // iOS: every Runner target configuration maps to exactly one flavor identity.
  const pbx = read('ios/Runner.xcodeproj/project.pbxproj');
  if (/DEVELOPMENT_TEAM\s*=/.test(pbx)) {
    problems.push(
      'project.pbxproj commits a DEVELOPMENT_TEAM; signing belongs to CI'
    );
  }
  if (/PROVISIONING_PROFILE(_SPECIFIER)?\s*=/.test(pbx)) {
    problems.push('project.pbxproj commits a provisioning profile');
  }
  const configs = [
    ...pbx.matchAll(
      /\t\t(\w{24}) \/\* ([\w-]+) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;\n([\s\S]*?)\n\t\t\tname = ([\w-]+);\n\t\t\};/g
    ),
  ];
  const runnerConfigs = configs.filter((m) =>
    m[3].includes('INFOPLIST_FILE = Runner/Info.plist;')
  );
  const testConfigs = configs.filter((m) => /\.RunnerTests;/.test(m[3]));
  const seen = new Map();
  for (const [flavor, spec] of Object.entries(identity.flavors)) {
    const expected = base + spec.suffix;
    for (const name of spec.iosConfigs) {
      const runner = runnerConfigs.filter((m) => m[4] === name);
      if (runner.length !== 1) {
        problems.push(`iOS Runner config ${name} found ${runner.length} times`);
        continue;
      }
      const body = runner[0][3];
      const bundle = body.match(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/)?.[1];
      if (bundle !== expected) {
        problems.push(
          `iOS ${name} (${flavor}) bundle id ${bundle} != ${expected}`
        );
      }
      const display = body
        .match(/APP_DISPLAY_NAME = ([^;]+);/)?.[1]
        ?.replace(/^"|"$/g, '');
      if (display !== spec.displayName) {
        problems.push(
          `iOS ${name} display name ${display} != ${spec.displayName}`
        );
      }
      seen.set(name, flavor);
      const tests = testConfigs.filter((m) => m[4] === name);
      const testBundle = tests[0]?.[3].match(
        /PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/
      )?.[1];
      if (tests.length !== 1 || testBundle !== `${expected}.RunnerTests`) {
        problems.push(
          `iOS RunnerTests ${name} bundle id ${testBundle} != ${expected}.RunnerTests`
        );
      }
    }
    const scheme = `ios/Runner.xcodeproj/xcshareddata/xcschemes/${spec.iosScheme}.xcscheme`;
    if (!existsSync(join(appRoot, scheme))) {
      problems.push(`missing iOS scheme ${spec.iosScheme}`);
    } else {
      const used = [
        ...read(scheme).matchAll(/buildConfiguration = "([\w-]+)"/g),
      ].map((m) => m[1]);
      const foreign = used.filter((c) => !spec.iosConfigs.includes(c));
      if (used.length === 0 || foreign.length) {
        problems.push(
          `scheme ${spec.iosScheme} uses configs outside ${flavor}: ${foreign.join(', ') || 'none'}`
        );
      }
    }
  }
  for (const m of runnerConfigs) {
    if (!seen.has(m[4])) {
      problems.push(`iOS Runner config ${m[4]} has no flavor identity`);
    }
  }
  const plist = read('ios/Runner/Info.plist');
  for (const key of ['CFBundleDisplayName', 'CFBundleName']) {
    if (
      !new RegExp(
        `<key>${key}</key>\\s*<string>\\$\\(APP_DISPLAY_NAME\\)</string>`
      ).test(plist)
    ) {
      problems.push(`Info.plist ${key} must be $(APP_DISPLAY_NAME)`);
    }
  }
  if (
    !/<key>CFBundleIdentifier<\/key>\s*<string>\$\(PRODUCT_BUNDLE_IDENTIFIER\)<\/string>/.test(
      plist
    )
  ) {
    problems.push(
      'Info.plist CFBundleIdentifier must be $(PRODUCT_BUNDLE_IDENTIFIER)'
    );
  }
  if (
    !read('ios/Flutter/Release.xcconfig').includes(
      '#include? "StoreSigning.xcconfig"'
    )
  ) {
    problems.push(
      'Release.xcconfig must optionally include StoreSigning.xcconfig'
    );
  }
  const iosIgnore = read('ios/.gitignore');
  for (const entry of [
    'Flutter/StoreSigning.xcconfig',
    'ExportOptions.plist',
  ]) {
    if (!iosIgnore.split('\n').includes(entry)) {
      problems.push(`ios/.gitignore must ignore ${entry}`);
    }
  }

  // Android: flavors, suffixes and fail-closed release signing.
  const gradle = read('android/app/build.gradle.kts');
  if (!gradle.includes(`val easyBaseApplicationId = "${base}"`)) {
    problems.push(
      'build.gradle.kts base application id does not match identity.json'
    );
  }
  for (const [flavor, spec] of Object.entries(identity.flavors)) {
    const block = gradle.match(
      new RegExp(`create\\("${flavor}"\\) \\{([\\s\\S]*?)\\n {8}\\}`)
    )?.[1];
    if (!block) {
      problems.push(`Android flavor ${flavor} missing`);
      continue;
    }
    const suffix = block.match(/applicationIdSuffix = "([^"]*)"/)?.[1] ?? '';
    if (suffix !== spec.suffix) {
      problems.push(`Android ${flavor} suffix "${suffix}" != "${spec.suffix}"`);
    }
    if (
      !block.includes(`manifestPlaceholders["appName"] = "${spec.displayName}"`)
    ) {
      problems.push(`Android ${flavor} appName != ${spec.displayName}`);
    }
    if (/signingConfig/.test(block)) {
      problems.push(
        `Android ${flavor} flavor must not set its own signingConfig`
      );
    }
  }
  if (/signingConfigs\.getByName\("debug"\)/.test(gradle)) {
    problems.push('build.gradle.kts references the debug signing config');
  }
  if (/key\.properties/.test(gradle)) {
    problems.push('build.gradle.kts must not read key.properties');
  }
  if (
    !/gradle\.taskGraph\.whenReady[\s\S]*throw GradleException/.test(gradle)
  ) {
    problems.push('build.gradle.kts lacks the fail-closed release task guard');
  }
  if (
    !read('android/app/src/main/AndroidManifest.xml').includes(
      'android:label="${appName}"'
    )
  ) {
    problems.push('AndroidManifest label must be ${appName}');
  }
  return problems;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === self) {
  const root = resolve(process.argv[2] ?? join(dirname(self), '..'));
  const problems = checkIdentity(root);
  for (const p of problems) console.error(`identity: ${p}`);
  if (problems.length) process.exit(1);
  console.log('EASY distribution identity OK');
}
