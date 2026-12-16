import type { CreateAdminAccessGrantPayload } from '@tuturuuu/internal-api/infrastructure';
import {
  ADMIN_ACCESS_PRESETS,
  ADMIN_ACCESS_SECTIONS,
  type AdminAccessRole,
  type AdminAccessSectionId,
} from '@/lib/admin-access/sections';

export const EXPIRY_CHOICES = ['none', '7', '30', '90'] as const;
export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number];

export interface GrantDraft {
  canWrite: boolean;
  email: string;
  expiry: ExpiryChoice;
  note: string;
  role: AdminAccessRole;
  sections: AdminAccessSectionId[];
  sendInvite: boolean;
}

function presetExpiry(role: AdminAccessRole): ExpiryChoice {
  const days = ADMIN_ACCESS_PRESETS[role].expiresInDays;
  return days === null ? 'none' : (String(days) as ExpiryChoice);
}

export function initialGrantDraft(): GrantDraft {
  return draftForRole(
    {
      canWrite: false,
      email: '',
      expiry: 'none',
      note: '',
      role: 'staff',
      sections: [],
      sendInvite: true,
    },
    'staff'
  );
}

/**
 * Picking a role applies its preset sections, edit rights and expiry while
 * keeping the address, note and invite choice. Custom keeps the current
 * sections so it can start from a preset.
 */
export function draftForRole(
  draft: GrantDraft,
  role: AdminAccessRole
): GrantDraft {
  const preset = ADMIN_ACCESS_PRESETS[role];
  return {
    ...draft,
    canWrite: role === 'auditor' ? false : preset.canWrite,
    expiry: presetExpiry(role),
    role,
    sections: role === 'custom' ? draft.sections : [...preset.sections],
  };
}

export function toggleDraftSection(
  draft: GrantDraft,
  section: AdminAccessSectionId,
  checked: boolean
): GrantDraft {
  const sections = checked
    ? [...new Set([...draft.sections, section])]
    : draft.sections.filter((item) => item !== section);
  return { ...draft, sections };
}

/** Whether edit rights would apply to any selected section. */
export function draftCanEditAnySection(draft: GrantDraft) {
  return (
    draft.role !== 'auditor' &&
    draft.sections.some((section) => ADMIN_ACCESS_SECTIONS[section].writable)
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export function canSubmitDraft(draft: GrantDraft) {
  return EMAIL.test(draft.email.trim()) && draft.sections.length > 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function draftToPayload(
  draft: GrantDraft,
  now: Date = new Date()
): CreateAdminAccessGrantPayload {
  return {
    canWrite: draftCanEditAnySection(draft) && draft.canWrite,
    email: draft.email.trim().toLowerCase(),
    expiresAt:
      draft.expiry === 'none'
        ? null
        : new Date(now.getTime() + Number(draft.expiry) * DAY_MS).toISOString(),
    ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
    role: draft.role,
    sections: [...draft.sections].sort(),
    sendInvite: draft.sendInvite,
  };
}
