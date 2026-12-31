import { describe, expect, it } from 'vitest';
import {
  generateMailAiDraftSchema,
  mailDraftPatchPayloadSchema,
  mailDraftPayloadSchema,
  sendMailPayloadSchema,
  suggestMailLabelsSchema,
} from './schemas';

describe('mail composition schemas', () => {
  it('allows recipient-free autosaved drafts', () => {
    expect(
      mailDraftPayloadSchema.parse({ bodyText: '', subject: '' }).to
    ).toEqual([]);
  });

  it('keeps the subject and recipients a draft edit leaves out', () => {
    expect(mailDraftPatchPayloadSchema.parse({ bodyText: 'Hi' })).toEqual({
      bodyText: 'Hi',
    });
    expect(mailDraftPatchPayloadSchema.parse({ to: [] })).toEqual({ to: [] });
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
