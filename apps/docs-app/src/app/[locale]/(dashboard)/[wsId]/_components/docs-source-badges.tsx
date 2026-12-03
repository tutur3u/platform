import { Globe2, Video } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

/**
 * Where a doc came from and whether it is public, as quiet labels.
 * `phoneHidden` keeps them for screen readers where a row hides them.
 */
export function DocsSourceBadges({
  source,
  isPublic,
  phoneHidden = false,
}: {
  source: 'meeting' | 'doc';
  isPublic: boolean;
  phoneHidden?: boolean;
}) {
  const t = useTranslations('docs-home');
  if (source !== 'meeting' && !isPublic) return null;
  return (
    <span
      className={cn(
        'flex shrink-0 items-center gap-1',
        phoneHidden && 'max-sm:sr-only'
      )}
    >
      {source === 'meeting' && (
        <Badge variant="secondary">
          <Video aria-hidden />
          {t('badge_meeting')}
        </Badge>
      )}
      {isPublic && (
        <Badge variant="outline">
          <Globe2 aria-hidden />
          {t('badge_public')}
        </Badge>
      )}
    </span>
  );
}
