import type {
  MailBootstrapResponse,
  MailMailbox,
} from '@tuturuuu/internal-api';
import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import {
  CREATE_ERROR_CODES,
  DELETE_ERROR_CODES,
  formatUnreadCount,
  knownErrorCode,
  parseSharedMailboxAddress,
  sidebarMailboxes,
  withCreatedMailbox,
  withoutMailbox,
} from './mail-shared-mailbox-model';

const mailbox = (id: string, type: MailMailbox['type']) =>
  ({ address: `${id}@tuturuuu.com`, id, type }) as MailMailbox;
const bootstrap = (mailboxes: MailMailbox[]): MailBootstrapResponse => ({
  labels: [],
  mailboxes,
  user: { email: 'me@tuturuuu.com', id: 'me' },
});

describe('parseSharedMailboxAddress', () => {
  it('accepts a local part or a full tuturuuu.com address', () => {
    expect(parseSharedMailboxAddress('  Security ')).toEqual({
      address: 'security@tuturuuu.com',
      kind: 'valid',
      localPart: 'security',
    });
    expect(parseSharedMailboxAddress('Contact@Tuturuuu.com')).toMatchObject({
      address: 'contact@tuturuuu.com',
      kind: 'valid',
    });
  });

  it('rejects empty, foreign, malformed and long addresses', () => {
    expect(parseSharedMailboxAddress('   ').kind).toBe('empty');
    expect(parseSharedMailboxAddress('team@example.com').kind).toBe(
      'wrong_domain'
    );
    expect(parseSharedMailboxAddress('two words').kind).toBe('invalid');
    expect(parseSharedMailboxAddress('@tuturuuu.com').kind).toBe('invalid');
    expect(parseSharedMailboxAddress('a'.repeat(65)).kind).toBe('too_long');
    expect(parseSharedMailboxAddress('a'.repeat(64)).kind).toBe('valid');
  });
});

describe('shared mailbox refusals', () => {
  it('maps server codes and falls back to forbidden on 403', () => {
    expect(
      knownErrorCode(
        new InternalApiError('x', 409, 'account_owns_address'),
        CREATE_ERROR_CODES
      )
    ).toBe('account_owns_address');
    expect(
      knownErrorCode(
        new InternalApiError('x', 409, 'catch_all_target'),
        DELETE_ERROR_CODES
      )
    ).toBe('catch_all_target');
    expect(
      knownErrorCode(new InternalApiError('x', 403), DELETE_ERROR_CODES)
    ).toBe('forbidden');
    expect(
      knownErrorCode(new InternalApiError('x', 500), CREATE_ERROR_CODES)
    ).toBeNull();
    expect(knownErrorCode(undefined, CREATE_ERROR_CODES)).toBeNull();
  });
});

describe('bootstrap cache updates', () => {
  it('adds a created mailbox once and removes a deleted one', () => {
    const personal = mailbox('me', 'personal');
    const created = mailbox('security', 'shared');
    const added = withCreatedMailbox(bootstrap([personal]), created);
    expect(added?.mailboxes.map(({ id }) => id)).toEqual(['me', 'security']);
    expect(withCreatedMailbox(added, created)).toBe(added);
    expect(withCreatedMailbox(undefined, created)).toBeUndefined();
    expect(
      withoutMailbox(added, 'security')?.mailboxes.map(({ id }) => id)
    ).toEqual(['me']);
  });
});

describe('sidebar mailbox order', () => {
  it('lists the personal inbox before shared mailboxes', () => {
    const rows = sidebarMailboxes([
      mailbox('security', 'shared'),
      mailbox('me', 'personal'),
      mailbox('contact', 'shared'),
    ]);
    expect(rows.map(({ id }) => id)).toEqual(['me', 'security', 'contact']);
  });

  it('caps the unread badge', () => {
    expect(formatUnreadCount(7)).toBe('7');
    expect(formatUnreadCount(120)).toBe('99+');
  });
});
