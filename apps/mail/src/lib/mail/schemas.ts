import { partialUpdate } from '@tuturuuu/utils/partial-update';
import { z } from 'zod';
import { mailAutomationSchema } from './automation/policy';
import { mailGroupPolicySchema } from './groups/policy';

const emailAddressSchema = z.string().trim().toLowerCase().email().max(254);

export const mailDraftPayloadSchema = z.object({
  clientMessageId: z.string().uuid().optional(),
  bodyHtml: z
    .string()
    .max(10 * 1024 * 1024)
    .nullable()
    .optional(),
  bodyText: z
    .string()
    .max(10 * 1024 * 1024)
    .nullable()
    .optional(),
  bcc: z.array(emailAddressSchema).max(100).optional(),
  cc: z.array(emailAddressSchema).max(100).optional(),
  inReplyTo: z.string().max(1024).nullable().optional(),
  references: z.array(z.string().max(1024)).max(50).optional(),
  recipientDisplayNames: z
    .record(emailAddressSchema, z.string().trim().min(1).max(320))
    .optional(),
  subject: z.string().trim().max(998).default(''),
  to: z.array(emailAddressSchema).max(100).default([]),
});

export const mailDraftPatchPayloadSchema = partialUpdate(
  mailDraftPayloadSchema
);

export const sendMailPayloadSchema = mailDraftPayloadSchema
  .extend({
    draftId: z.string().uuid().nullable().optional(),
  })
  .refine(
    (value) =>
      value.to.length + (value.cc?.length ?? 0) + (value.bcc?.length ?? 0) > 0,
    { message: 'At least one recipient is required', path: ['to'] }
  );

export const updateMailMailboxSettingsSchema = z.object({
  automation: mailAutomationSchema.optional(),
  groupPolicy: mailGroupPolicySchema.nullable().optional(),
  aiInstructions: z.string().max(20_000).optional(),
  autoDraftEnabled: z.boolean().optional(),
  outboundProviderOverride: z.enum(['cloudflare', 'ses']).nullable().optional(),
  senderName: z.string().trim().max(160).optional(),
  signatureHtml: z.string().max(100_000).nullable().optional(),
  signatureText: z.string().max(50_000).nullable().optional(),
});

/** The longest an action may say it waited for an Undo: one day. */
const MAIL_MAX_HELD_MS = 86_400_000;

export const updateMailStatePayloadSchema = z
  .object({
    heldForMs: z.number().int().min(0).max(MAIL_MAX_HELD_MS).optional(),
    snoozedUntil: z.iso.datetime().optional(),
    action: z.enum([
      'archive',
      'mark_read',
      'mark_unread',
      'restore',
      'star',
      'trash',
      'unstar',
      'snooze',
      'unsnooze',
      'mute',
      'unmute',
    ]),
  })
  .superRefine(validateSnooze);

export const createSharedMailboxPayloadSchema = z.object({
  address: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .regex(
      /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@tuturuuu\.com$/u,
      'Enter a valid @tuturuuu.com address'
    )
    .refine((value) => (value.split('@')[0]?.length ?? 0) <= 64, {
      message: 'Address local part must be 64 characters or fewer',
    }),
  displayName: z.string().trim().max(160).optional(),
});

export const upsertMailboxMemberPayloadSchema = z
  .object({
    role: z.enum(['owner', 'admin', 'sender', 'viewer']),
    userId: z.string().uuid().optional(),
    email: emailAddressSchema.optional(),
  })
  .refine((value) => Boolean(value.userId) !== Boolean(value.email), {
    message: 'Provide either userId or email',
  });

export const mailBulkPayloadSchema = z
  .object({
    action: z.enum([
      'add_label',
      'archive',
      'clear_folder',
      'mark_read',
      'mark_unread',
      'move_to_folder',
      'remove_label',
      'restore',
      'star',
      'trash',
      'unstar',
      'snooze',
      'unsnooze',
      'mute',
      'unmute',
    ]),
    folderId: z.string().uuid().optional(),
    snoozedUntil: z.iso.datetime().optional(),
    labelId: z.string().uuid().optional(),
    messageIds: z.array(z.string().uuid()).min(1).max(100),
  })
  .superRefine((value, ctx) => {
    validateSnooze(value, ctx);
    if (
      (value.action === 'add_label' || value.action === 'remove_label') &&
      !value.labelId
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'labelId is required',
        path: ['labelId'],
      });
    }
    if (value.action === 'move_to_folder' && !value.folderId) {
      ctx.addIssue({
        code: 'custom',
        message: 'folderId is required',
        path: ['folderId'],
      });
    }
  });

export const mailThreadBulkPayloadSchema = z
  .object({
    action: z.enum([
      'add_label',
      'archive',
      'mark_read',
      'mark_unread',
      'remove_label',
      'restore',
      'star',
      'trash',
      'unstar',
      'snooze',
      'unsnooze',
      'mute',
      'unmute',
    ]),
    snoozedUntil: z.iso.datetime().optional(),
    labelId: z.string().uuid().optional(),
    threadIds: z.array(z.string().uuid()).min(1).max(100),
  })
  .superRefine((value, ctx) => {
    validateSnooze(value, ctx);
    if (
      (value.action === 'add_label' || value.action === 'remove_label') &&
      !value.labelId
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'labelId is required',
        path: ['labelId'],
      });
    }
  });

const mailOrganizationFields = z.object({
  aiAutoApply: z.boolean().optional(),
  aiEnabled: z.boolean().optional(),
  aiInstructions: z.string().trim().max(4000).optional(),
  color: z.string().trim().max(64).nullable().optional(),
  description: z.string().trim().max(500).optional(),
  name: z.string().trim().min(1).max(80),
});

export const createMailOrganizationSchema = mailOrganizationFields.refine(
  (value) => !value.aiAutoApply || value.aiEnabled,
  {
    message: 'AI auto-apply requires AI labeling to be enabled',
    path: ['aiAutoApply'],
  }
);

export const updateMailOrganizationSchema = mailOrganizationFields
  .partial()
  .refine((value) => value.aiEnabled !== false || !value.aiAutoApply, {
    message: 'AI auto-apply requires AI labeling to be enabled',
    path: ['aiAutoApply'],
  });

export const generateMailAiDraftSchema = z.object({
  bodyHtml: z.string().max(200_000).optional(),
  bodyText: z.string().max(100_000).optional(),
  instructions: z.string().trim().min(1).max(4000),
  mode: z.enum(['draft', 'follow_up', 'rewrite']),
  recipients: z.array(emailAddressSchema).max(50).optional(),
  subject: z.string().max(998).optional(),
  threadId: z.string().uuid().optional(),
});

export const suggestMailLabelsSchema = z
  .object({
    action: z.enum(['classify', 'suggest_labels']),
    apply: z.boolean().optional(),
    instructions: z.string().trim().max(4000).optional(),
    threadIds: z.array(z.string().uuid()).max(50).optional(),
  })
  .refine(
    (value) => value.action !== 'classify' || Boolean(value.threadIds?.length),
    {
      message: 'threadIds are required for classification',
      path: ['threadIds'],
    }
  );

function validateSnooze(
  value: { action: string; snoozedUntil?: string },
  ctx: z.RefinementCtx
) {
  if (
    value.action === 'snooze' &&
    (!value.snoozedUntil ||
      Date.parse(value.snoozedUntil) <= Date.now() ||
      Date.parse(value.snoozedUntil) > Date.now() + 365 * 86400000)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['snoozedUntil'],
      message: 'Choose a future snooze time within one year',
    });
  }
}
