'use client';

import { Building2, Globe, Lock, Users } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import type { WikiSpaceVisibility } from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { Badge } from '../badge';

export const wikiVisibilityIcons: Record<WikiSpaceVisibility, typeof Globe> = {
  workspace: Building2,
  restricted: Lock,
  authenticated: Users,
  public: Globe,
};

/** `authenticated` (any Tuturuuu account) is the one setting worth a warning. */
export function wikiVisibilityTone(visibility: WikiSpaceVisibility) {
  return visibility === 'authenticated' ? 'warning' : 'outline';
}

export function WikiVisibilityBadge({
  visibility,
  className,
}: {
  visibility: WikiSpaceVisibility;
  className?: string;
}) {
  const t = useTranslations('wiki.visibility');
  const Icon = wikiVisibilityIcons[visibility];
  return (
    <Badge
      className={cn('gap-1 font-medium', className)}
      variant={wikiVisibilityTone(visibility)}
    >
      <Icon aria-hidden />
      {t(visibility)}
    </Badge>
  );
}
