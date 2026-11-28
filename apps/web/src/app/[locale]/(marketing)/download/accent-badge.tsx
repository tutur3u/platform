import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import type { DownloadPlatform } from '@/lib/download-platform';
import { PLATFORM_ACCENTS } from './platform-accent';

export function AccentBadge({
  platform,
  children,
}: {
  platform: DownloadPlatform;
  children: string;
}) {
  const accent = PLATFORM_ACCENTS[platform];
  return (
    <Badge
      variant="outline"
      className={cn('gap-1.5 font-medium text-foreground', accent.badge)}
    >
      <span
        className={cn('size-1.5 rounded-full', accent.dot)}
        aria-hidden="true"
      />
      {children}
    </Badge>
  );
}
