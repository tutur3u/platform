import { describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/satellite/user-nav-client', () => ({ default: () => null }));

import { selectionFromKey } from './mail-mailbox-switcher';
import { mailIdentity } from './mail-user-nav';

const user = {
  avatarUrl: 'https://example.test/me.png',
  name: 'Võ Hoàng Phúc',
};

describe('mailIdentity', () => {
  it('shows a shared mailbox as itself, without the person avatar', () => {
    expect(
      mailIdentity({
        account: null,
        mailbox: {
          address: 'team@example.com',
          displayName: 'Marketing',
          type: 'shared',
        },
        user,
      })
    ).toEqual({
      avatarUrl: null,
      email: 'team@example.com',
      name: 'Marketing',
    });
  });

  it('keeps the person on their personal mailbox with its address', () => {
    expect(
      mailIdentity({
        account: null,
        mailbox: {
          address: 'person@example.com',
          displayName: 'Phúc',
          type: 'personal',
        },
        user,
      })
    ).toEqual({
      avatarUrl: user.avatarUrl,
      email: 'person@example.com',
      name: user.name,
    });
  });

  it('uses the connected account address while a connected account is open', () => {
    expect(
      mailIdentity({
        account: { address: 'person@example.org' },
        mailbox: null,
        user,
      })
    ).toMatchObject({ email: 'person@example.org', name: user.name });
  });

  it('falls back to the signed-in user before anything is selected', () => {
    expect(mailIdentity({ account: null, mailbox: null, user })).toBeNull();
  });
});

describe('selectionFromKey', () => {
  it('maps switcher values to selections', () => {
    expect(selectionFromKey('managed:mb-1')).toEqual({
      kind: 'managed',
      mailboxId: 'mb-1',
    });
    expect(selectionFromKey('connected:acc-1')).toEqual({
      accountId: 'acc-1',
      kind: 'connected',
    });
    expect(selectionFromKey('managed:')).toBeNull();
    expect(selectionFromKey('other:x')).toBeNull();
  });
});
