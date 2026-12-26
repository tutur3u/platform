// Packages that ship untranspiled source, inside Bun's isolated store.
const untranspiled = [
  '\\.bun',
  '(@)?react-native',
  '(@)?expo',
  '@supabase',
  'test-renderer',
  'plist',
].join('|');

module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  transformIgnorePatterns: [
    `/node_modules/(?!(${untranspiled}))`,
    '/node_modules/@react-native/babel-preset/',
  ],
  setupFilesAfterEnv: ['<rootDir>/test/setup.tsx'],
};
