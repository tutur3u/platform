import { Check, Copy, Info } from '@tuturuuu/icons/lucide';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useState } from 'react';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { IconButton } from './icon-fact';

/** Everything the icons say, in words, with the exact id to copy. */
export function ModelDetails({ title, id, facts, children }: { title: string; id: string; children?: ReactNode; facts: readonly (readonly [label: string, value: string | undefined])[] }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyText(id)) setCopied(true);
    else toast.error(t('models.copyFailed'));
  };
  return (
    <Popover onOpenChange={() => setCopied(false)}>
      <PopoverTrigger asChild><IconButton icon={Info} label={t('models.details', { name: title })} /></PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto max-w-[calc(100vw-2rem)] space-y-3 p-4 text-sm">
        <p className="font-medium">{title}</p>
        <div className="flex items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2">
          <code className="min-w-0 flex-1 text-xs [overflow-wrap:anywhere]">{id}</code>
          <IconButton icon={copied ? Check : Copy} label={t(copied ? 'models.copied' : 'models.copyId')} className="size-7" onClick={() => void copy()} />
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
          {facts.map(([label, value]) => value && (
            <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
        {children}
      </PopoverContent>
    </Popover>
  );
}
