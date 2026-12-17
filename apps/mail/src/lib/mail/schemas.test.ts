import { describe, expect, it } from 'vitest';
import {
  generateMailAiDraftSchema,
  mailDraftPayloadSchema,
  sendMailPayloadSchema,
  suggestMailLabelsSchema,
  upsertMailboxMemberPayloadSchema,
} from './schemas';

describe('mail composition schemas', () => {
  it('allows recipient-free autosaved drafts', () => {
    expect(
      mailDraftPayloadSchema.parse({ bodyText: '', subject: '' }).to
    ).toEqual([]);
  });

  it('accepts a stable client message ID for offline draft replay', () => {
    const payload = {
      clientMessageId: '6c9b30b1-770d-4196-921b-ad21e25f9864',
      subject: 'Offline draft',
      to: [],
    };
    expect(mailDraftPayloadSchema.parse(payload).clientMessageId).toBe(
      payload.clientMessageId
    );
    expect(
      mailDraftPayloadSchema.safeParse({ ...payload, clientMessageId: 'bad' })
        .success
    ).toBe(false);
  });

  it('requires at least one combined recipient before sending', () => {
    expect(
      sendMailPayloadSchema.safeParse({ subject: '', to: [] }).success
    ).toBe(false);
    expect(
      sendMailPayloadSchema.safeParse({
        bcc: ['private@example.com'],
        subject: '',
        to: [],
      }).success
    ).toBe(true);
  });

  it('retains validated recipient display names separately from addresses', () => {
    const payload = mailDraftPayloadSchema.parse({
      recipientDisplayNames: { 'phucvo@tuturuuu.com': 'Võ Hoàng Phúc' },
      subject: 'Hello',
      to: ['phucvo@tuturuuu.com'],
    });

    expect(payload.recipientDisplayNames).toEqual({
      'phucvo@tuturuuu.com': 'Võ Hoàng Phúc',
    });
  });

  it('requires explicit instructions for AI drafts and threads for classification', () => {
    expect(
      generateMailAiDraftSchema.safeParse({ instructions: '', mode: 'draft' })
        .success
    ).toBe(false);
    expect(
      suggestMailLabelsSchema.safeParse({ action: 'classify' }).success
    ).toBe(false);
  });
});

describe('mailbox member payload', () => {
  const parse = (target: Record<string, string>) =>
    upsertMailboxMemberPayloadSchema.safeParse({ role: 'viewer', ...target })
      .success;

  it('takes one target, by any account id the database can hold', () => {
    expect(parse({ userId: '6c9b30b1-770d-4196-921b-ad21e25f9864' })).toBe(
      true
    );
    expect(parse({ userId: '00000000-0000-0000-0000-000000000002' })).toBe(
      true
    );
    expect(parse({ userId: 'not-an-id' })).toBe(false);
    expect(parse({})).toBe(false);
    expect(
      parse({
        email: 'member@example.com',
        userId: '6c9b30b1-770d-4196-921b-ad21e25f9864',
      })
    ).toBe(false);
  });
});
