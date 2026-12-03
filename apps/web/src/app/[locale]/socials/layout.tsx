import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { createLocalizedMarketingMetadata } from '@/lib/seo/marketing-metadata';
import { marketingFontVariables } from '../(marketing)/marketing-fonts';

export const generateMetadata = createLocalizedMarketingMetadata({
  namespace: 'marketingSeo.socials',
  pathname: '/socials',
});

/**
 * Standalone link page: it carries its own language switch and sign-off
 * instead of the marketing navbar and footer, so the links stay above the fold
 * on a phone.
 */
export default function SocialsLayout({ children }: { children: ReactNode }) {
  return (
    <div className={cn('contents', marketingFontVariables)}>{children}</div>
  );
}
