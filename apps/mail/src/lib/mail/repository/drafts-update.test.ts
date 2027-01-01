import type { UpdateMailDraftPayload } from '@tuturuuu/internal-api';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MailRouteContext } from '../types';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  message: {} as Record<string, unknown>,
  recipients: [] as Record<string, unknown>[],
}));

vi.mock('./bootstrap', () => ({
  requireMailboxAccess: async () => ({ admin: {} }),
}));
vi.mock('./messages', () => ({ getMailMessage: async () => ({}) }));
vi.mock('./shared', () => {
  function table(name: string) {
    let kinds: unknown[] | null = null;
    let run = () => {};
    const query = {
      delete: () => {
        run = () => {
          db.recipients = db.recipients.filter(
            (row) => kinds !== null && !kinds.includes(row.kind)
          );
        };
        return query;
      },
      eq: () => query,
      in: (_column: string, values: unknown[]) => {
        kinds = values;
        return query;
      },
      insert: (rows: Row[]) => {
        run = () => db.recipients.push(...rows);
        return query;
      },
      maybeSingle: async () => ({ data: { ...db.message }, error: null }),
      select: () => query,
      update: (row: Row) => {
        if (name === 'mail_messages')
          run = () => Object.assign(db.message, row);
        return query;
      },
      then(resolve: (value: unknown) => void) {
        run();
        resolve({ error: null });
      },
    };
    return query;
  }
  return {
    mailMessageTable: () => table('mail_messages'),
    normalizeAddress: (value: string) => value.trim().toLowerCase(),
    privateTable: (_admin: unknown, name: string) => table(name),
  };
});

import { updateMailDraft } from './drafts';

const update = (payload: UpdateMailDraftPayload) =>
  updateMailDraft({
    ctx: {} as MailRouteContext,
    draftId: 'draft',
    mailboxId: 'mailbox',
    payload,
  });
const recipients = () =>
  db.recipients.map((row) => `${row.kind}:${row.address}`).sort();

beforeEach(() => {
  db.message = {
    body_html: '<p>Stored</p>',
    body_text: 'Stored',
    id: 'draft',
    subject: 'Stored subject',
  };
  db.recipients = [
    { address: 'to@example.test', kind: 'to' },
    { address: 'cc@example.test', kind: 'cc' },
    { address: 'bcc@example.test', kind: 'bcc' },
  ];
});

it('keeps body and recipients when only the subject changes', async () => {
  await update({ subject: 'Renamed' });

  expect(db.message).toMatchObject({
    body_html: '<p>Stored</p>',
    body_text: 'Stored',
    subject: 'Renamed',
  });
  expect(recipients()).toEqual([
    'bcc:bcc@example.test',
    'cc:cc@example.test',
    'to:to@example.test',
  ]);
});

it('replaces only the recipient kinds the request names', async () => {
  await update({ cc: [], to: ['new@example.test'] });

  expect(db.message).toMatchObject({ subject: 'Stored subject' });
  expect(recipients()).toEqual(['bcc:bcc@example.test', 'to:new@example.test']);
});
