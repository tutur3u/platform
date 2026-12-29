import { resolveStoreUrl } from '../storeUrl';

const APPLE = 'https://apps.apple.com/app/id1';
const GOOGLE = 'https://play.google.com/store/apps/details?id=x';

test('accepts each platform its own store', () => {
  expect(resolveStoreUrl('ios', ` ${APPLE} `)).toBe(APPLE);
  expect(resolveStoreUrl('android', GOOGLE)).toBe(GOOGLE);
});

test.each([
  ['ios', GOOGLE],
  ['android', APPLE],
  ['unknown', APPLE],
  ['ios', 'http://apps.apple.com/app/id1'],
  ['ios', 'https://apps.apple.com:8443/app/id1'],
  ['ios', 'https://apps.apple.com.example.org/app/id1'],
  ['ios', 'https://apps.apple.com@example.org/app/id1'],
  ['ios', ''],
  ['ios', null],
] as const)('refuses %s %s', (platform, value) => {
  expect(resolveStoreUrl(platform, value)).toBeNull();
});
