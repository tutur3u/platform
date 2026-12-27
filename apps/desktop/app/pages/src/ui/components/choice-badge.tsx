import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../i18n';
import { choiceTone } from '../lib/choices';
import type { Collection } from '../types';

const VARIANTS = { neutral: 'secondary', info: 'outline', success: 'success', warning: 'warning', error: 'error' } as const;

/** A status or another choice: its label in words, with a colour for the ones Lumen knows. */
export function ChoiceBadge({ collection, value, className }: { collection?: Collection; value: string; className?: string }) {
  const { optionLabel } = useI18n();
  const tone = choiceTone(value);
  return (
    <Badge variant={tone ? VARIANTS[tone] : 'outline'} className={cn('max-w-full', tone === 'info' && 'border-dynamic-blue/20 bg-dynamic-blue/10 text-dynamic-blue', className)}>
      <span className="truncate">{optionLabel(collection, value)}</span>
    </Badge>
  );
}
