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
  // The first render of a file compiles its imports, which is slow on CI.
  testTimeout: 20_000,
  roots: ['<rootDir>/src', '<rootDir>/test'],
  // The shared packages have no Babel helpers of their own.
  modulePaths: ['<rootDir>/node_modules'],
  transformIgnorePatterns: [
    `/node_modules/(?!(${untranspiled}))`,
    '/node_modules/@react-native/babel-preset/',
  ],
  setupFilesAfterEnv: ['<rootDir>/test/setup.tsx'],
};
