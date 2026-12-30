const { files, useNoBackupRules } = require('../plugins/with-no-backup.js');
const { default: config } = require('../app.config');

const domains = ['sharedpref', 'database', 'file', 'root']
  .flatMap((domain) => [domain, `device_${domain}`])
  .concat('external');

test('no part of the app data is copied off the phone', () => {
  const extraction: string = files['app_data_extraction_rules.xml'];
  const parts = [
    files['app_backup_rules.xml'],
    extraction.slice(0, extraction.indexOf('</cloud-backup>')),
    extraction.slice(extraction.indexOf('<device-transfer>')),
  ];
  for (const part of parts) {
    expect(part).not.toContain('<include');
    for (const domain of domains) {
      expect(part).toContain(`<exclude domain="${domain}" path="." />`);
    }
  }
});

test('the manifest uses these rules and no other', () => {
  const application = {
    $: {
      'android:name': '.MainApplication',
      'android:allowBackup': 'true',
      'android:dataExtractionRules': '@xml/other',
    },
  };
  useNoBackupRules({ manifest: { application: [application] } });
  expect(application.$).toEqual({
    'android:name': '.MainApplication',
    'android:allowBackup': 'false',
    'android:fullBackupContent': '@xml/app_backup_rules',
    'android:dataExtractionRules': '@xml/app_data_extraction_rules',
  });
});

test('the secure storage plugin does not add its own rules', () => {
  expect(config.plugins).toContain('./plugins/with-no-backup.js');
  expect(config.plugins).toContainEqual([
    'expo-secure-store',
    { faceIDPermission: false, configureAndroidBackup: false },
  ]);
});
