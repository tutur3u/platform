import { z } from 'zod';
import {
  ADMIN_ACCESS_PRESETS,
  ADMIN_ACCESS_ROLES,
  ADMIN_ACCESS_SECTION_IDS,
  type AdminAccessRole,
  type AdminAccessSectionId,
  MAX_ADMIN_ACCESS_EXPIRY_DAYS,
} from './sections';

const DAY_MS = 24 * 60 * 60 * 1000;

const grantInputSchema = z.object({
  canWrite: z.boolean().optional(),
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  /** ISO time, null for no expiry, or omitted for the role's default. */
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  note: z.string().trim().max(500).optional(),
  role: z.enum(ADMIN_ACCESS_ROLES as [AdminAccessRole, ...AdminAccessRole[]]),
  sections: z
    .array(
      z.enum(
        ADMIN_ACCESS_SECTION_IDS as unknown as [
          AdminAccessSectionId,
          ...AdminAccessSectionId[],
        ]
      )
    )
    .min(1)
    .max(ADMIN_ACCESS_SECTION_IDS.length),
  sendInvite: z.boolean().optional(),
});

export interface AdminAccessGrantInput {
  canWrite: boolean;
  email: string;
  expiresAt: string | null;
  note: string | null;
  role: AdminAccessRole;
  sections: AdminAccessSectionId[];
  sendInvite: boolean;
}

export type AdminAccessGrantInputError =
  | 'invalid'
  | 'auditor_write'
  | 'expiry_past'
  | 'expiry_too_far';

/**
 * Validates a grant request. Auditors are always read-only: asking for an
 * auditor with write access is refused rather than silently downgraded.
 * Omitting `expiresAt` applies the role's default expiry.
 */
export function parseAdminAccessGrantInput(
  body: unknown,
  now: Date = new Date()
):
  | { ok: true; value: AdminAccessGrantInput }
  | { error: AdminAccessGrantInputError; ok: false } {
  const parsed = grantInputSchema.safeParse(body);
  if (!parsed.success) return { error: 'invalid', ok: false };
  const input = parsed.data;
  const preset = ADMIN_ACCESS_PRESETS[input.role];
  const canWrite = input.canWrite ?? preset.canWrite;
  if (input.role === 'auditor' && canWrite) {
    return { error: 'auditor_write', ok: false };
  }

  let expiresAt: string | null;
  if (input.expiresAt === undefined) {
    expiresAt =
      preset.expiresInDays === null
        ? null
        : new Date(now.getTime() + preset.expiresInDays * DAY_MS).toISOString();
  } else if (input.expiresAt === null) {
    expiresAt = null;
  } else {
    const time = Date.parse(input.expiresAt);
    if (time <= now.getTime()) return { error: 'expiry_past', ok: false };
    if (time > now.getTime() + MAX_ADMIN_ACCESS_EXPIRY_DAYS * DAY_MS) {
      return { error: 'expiry_too_far', ok: false };
    }
    expiresAt = new Date(time).toISOString();
  }

  return {
    ok: true,
    value: {
      canWrite,
      email: input.email,
      expiresAt,
      note: input.note ? input.note : null,
      role: input.role,
      sections: [...new Set(input.sections)].sort(),
      sendInvite: input.sendInvite ?? false,
    },
  };
}
