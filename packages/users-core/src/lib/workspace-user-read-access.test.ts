import { describe, expect, it } from 'vitest';
import { keepHiddenFields } from './workspace-user-read-access';

const privateFields = [
  'email',
  'phone',
  'birthday',
  'gender',
  'ethnicity',
  'guardian',
  'national_id',
  'address',
  'note',
];
const publicFields = ['full_name', 'display_name', 'avatar_url'];
const cases = [
  ...privateFields.map((field) => [field, 'view_users_private_info'] as const),
  ...publicFields.map((field) => [field, 'view_users_public_info'] as const),
];
const all = [
  'update_users',
  'view_users_private_info',
  'view_users_public_info',
];
const allow = (names: string[]) => ({
  containsPermission: (permission: string) => names.includes(permission),
});

describe.each(cases)('keepHiddenFields for %s', (field, permission) => {
  const hidden = allow(all.filter((name) => name !== permission));

  it.each([null, undefined, '', '  '])(
    'keeps the stored value when a hidden field is sent as %j',
    (value) => {
      const result = keepHiddenFields(
        { [field]: value, archived: false },
        hidden
      );
      expect(Object.keys(result)).toEqual(['archived']);
    }
  );

  it('passes on a new value for a hidden field', () => {
    expect(keepHiddenFields({ [field]: 'New value' }, hidden)).toEqual({
      [field]: 'New value',
    });
  });

  it.each([null, ''])('lets a visible field be cleared with %j', (value) => {
    expect(keepHiddenFields({ [field]: value }, allow([permission]))).toEqual({
      [field]: value,
    });
  });
});

it('leaves the submitted object and the archive fields unchanged', () => {
  const changes = { archived_until: null, phone: '' };
  expect(keepHiddenFields(changes, allow([]))).toEqual({
    archived_until: null,
  });
  expect(changes).toEqual({ archived_until: null, phone: '' });
});
