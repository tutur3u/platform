import { Facebook, Instagram, Linkedin } from '@tuturuuu/icons/brands';
import type { LucideIcon } from '@tuturuuu/icons/lucide-static';

export type TuturuuuSocialId = 'facebook' | 'instagram' | 'linkedin';

export interface TuturuuuSocialLink {
  id: TuturuuuSocialId;
  label: string;
  /** Account name shown under the network label. */
  handle: string;
  href: string;
  icon: LucideIcon;
}

/**
 * Tuturuuu's official social accounts, shared by the marketing footer and the
 * `/socials` page so both always point at the same profiles.
 */
export const TUTURUUU_SOCIAL_LINKS: readonly TuturuuuSocialLink[] = [
  {
    id: 'facebook',
    label: 'Facebook',
    handle: 'Tuturuuu',
    href: 'https://www.facebook.com/share/1EMfKtHHwF/',
    icon: Facebook,
  },
  {
    id: 'instagram',
    label: 'Instagram',
    handle: '@tutu.ruuu',
    href: 'https://www.instagram.com/tutu.ruuu',
    icon: Instagram,
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    handle: 'Tuturuuu',
    href: 'https://www.linkedin.com/company/tuturuuu/posts/',
    icon: Linkedin,
  },
];

/** Public contact address for the CEO. No phone number is published. */
export const TUTURUUU_CEO_EMAIL = 'phucvo@tuturuuu.com';
