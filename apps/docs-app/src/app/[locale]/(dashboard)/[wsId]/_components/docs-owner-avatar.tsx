import { Avatar, AvatarFallback } from '@tuturuuu/ui/avatar';
import { cn } from '@tuturuuu/utils/format';

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1
      ? `${words[0]?.[0] ?? ''}${words.at(-1)?.[0] ?? ''}`
      : (words[0]?.slice(0, 2) ?? '');
  return letters.toLocaleUpperCase();
}

/** Owner initials; the name itself sits beside it or in the label. */
export function DocsOwnerAvatar({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <Avatar aria-hidden className={cn('size-6', className)}>
      <AvatarFallback>
        <span className="font-medium text-xs">{initials(name)}</span>
      </AvatarFallback>
    </Avatar>
  );
}
