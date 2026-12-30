const fs = require('node:fs');
const path = require('node:path');
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
} = require('expo/config-plugins');

// Android treats storage that is readable before the first unlock as separate
// `device_` domains.
const domains = [
  'sharedpref',
  'database',
  'file',
  'root',
  'external',
  'device_sharedpref',
  'device_database',
  'device_file',
  'device_root',
];

const excludes = (indent) =>
  domains
    .map((domain) => `${indent}<exclude domain="${domain}" path="." />`)
    .join('\n');

/**
 * Keeps all app data out of cloud backup and out of transfers to a new phone,
 * which `allowBackup: false` does not stop on Android 12 and later. The stored
 * values are encrypted with keys that never leave the phone, and entries of the
 * Flutter app would arrive without them.
 */
const files = {
  // Android 11 and earlier.
  'app_backup_rules.xml': `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
${excludes('  ')}
</full-backup-content>
`,
  'app_data_extraction_rules.xml': `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${excludes('    ')}
  </cloud-backup>
  <device-transfer>
${excludes('    ')}
  </device-transfer>
</data-extraction-rules>
`,
};

function useNoBackupRules(manifest) {
  const { $ } = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  $['android:allowBackup'] = 'false';
  $['android:fullBackupContent'] = '@xml/app_backup_rules';
  $['android:dataExtractionRules'] = '@xml/app_data_extraction_rules';
  return manifest;
}

module.exports = (config) =>
  withDangerousMod(
    withAndroidManifest(config, (mod) => {
      mod.modResults = useNoBackupRules(mod.modResults);
      return mod;
    }),
    [
      'android',
      (mod) => {
        const folder = path.join(
          mod.modRequest.platformProjectRoot,
          'app/src/main/res/xml'
        );
        fs.mkdirSync(folder, { recursive: true });
        for (const [name, content] of Object.entries(files)) {
          fs.writeFileSync(path.join(folder, name), content);
        }
        return mod;
      },
    ]
  );
module.exports.files = files;
module.exports.useNoBackupRules = useNoBackupRules;
