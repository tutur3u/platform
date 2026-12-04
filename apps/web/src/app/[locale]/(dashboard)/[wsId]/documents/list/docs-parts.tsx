import { FileText, Globe2, Video } from '@tuturuuu/icons';
import { Avatar, AvatarFallback } from '@tuturuuu/ui/avatar';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1
      ? `${words[0]?.[0] ?? ''}${words.at(-1)?.[0] ?? ''}`
      : (words[0]?.slice(0, 2) ?? '');
  return letters.toLocaleUpperCase();
}

/** Owner initials; the name itself sits beside it. */
export function DocsOwnerAvatar({ name }: { name: string }) {
  return (
    <Avatar aria-hidden className="size-6">
      <AvatarFallback>
        <span className="font-bold text-xs">{initials(name)}</span>
      </AvatarFallback>
    </Avatar>
  );
}

/** The doc's type: a meeting doc takes Meet's tone, a plain doc stays quiet. */
export function DocsTypeIcon({
  source,
  className,
}: {
  source: 'meeting' | 'doc';
  className?: string;
}) {
  const Icon = source === 'meeting' ? Video : FileText;
  return (
    <span
      aria-hidden
      data-doc-type={source}
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-md',
        source === 'meeting'
          ? 'bg-dynamic-purple/15 text-dynamic-purple'
          : 'bg-muted text-muted-foreground',
        className
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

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
  const t = useTranslations('docs-list');
  if (source !== 'meeting' && !isPublic) return null;
  return (
    <span
      className={cn(
        'flex shrink-0 items-center gap-1',
        phoneHidden && 'max-sm:sr-only'
      )}
    >
      {source === 'meeting' && (
        <Badge variant="secondary" size="sm">
          <Video aria-hidden />
          {t('badge_meeting')}
        </Badge>
      )}
      {isPublic && (
        <Badge variant="outline" size="sm">
          <Globe2 aria-hidden />
          {t('badge_public')}
        </Badge>
      )}
    </span>
  );
}
