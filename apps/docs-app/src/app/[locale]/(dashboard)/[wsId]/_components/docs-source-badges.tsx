import { Globe2, Video } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';

/** Where a doc came from and whether it is public, as quiet labels. */
export function DocsSourceBadges({
  source,
  isPublic,
}: {
  source: 'meeting' | 'doc';
  isPublic: boolean;
}) {
  const t = useTranslations('docs-home');
  if (source !== 'meeting' && !isPublic) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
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
