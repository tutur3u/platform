import { Keyboard } from '@tuturuuu/icons/lucide';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';

type ShortcutRow = {
  readonly keys: readonly string[];
  readonly alt?: readonly string[];
  readonly label: MessageKey;
};

const SHORTCUTS: readonly ShortcutRow[] = [
  { keys: ['↑', '↓'], alt: ['J', 'K'], label: 'notifications.shortcuts.move' },
  { keys: ['Enter'], label: 'notifications.shortcuts.open' },
  { keys: ['X'], alt: ['Space'], label: 'notifications.shortcuts.select' },
  { keys: ['Shift', 'X'], label: 'notifications.shortcuts.range' },
  { keys: ['Esc'], label: 'notifications.shortcuts.clear' },
  { keys: ['?'], label: 'notifications.shortcuts.help' },
];

function KeyCap({ label }: { label: string }) {
  return (
    <kbd className="inline-flex min-w-5 items-center justify-center rounded border bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs leading-snug tabular-nums">
      {label}
    </kbd>
  );
}

function KeySet({ keys }: { keys: readonly string[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {keys.map((key) => (
        <KeyCap key={key} label={key} />
      ))}
    </span>
  );
}

/** Compact hint strip under the list on desktop widths; no focus rings added. */
export function NotificationShortcutHints({
  onShowAll,
}: {
  onShowAll: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="pt-2 hidden flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-muted-foreground text-xs leading-snug md:flex">
      {SHORTCUTS.slice(0, 4).map((row) => (
        <span key={row.label} className="inline-flex items-center gap-1.5">
          <KeySet keys={row.keys} />
          <span>{t(row.label)}</span>
        </span>
      ))}
      <button
        type="button"
        onClick={onShowAll}
        className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 outline-none hover:text-foreground"
      >
        <Keyboard aria-hidden="true" className="size-3.5" />
        <span>{t('notifications.shortcuts.button')}</span>
        <KeyCap label="?" />
      </button>
    </div>
  );
}

export function NotificationShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-balance text-base leading-snug">
            {t('notifications.shortcuts.title')}
          </DialogTitle>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5 text-sm leading-snug">
          {SHORTCUTS.map((row) => (
            <div key={row.label} className="contents">
              <dt className="flex items-center gap-1.5">
                <KeySet keys={row.keys} />
                {row.alt && <KeySet keys={row.alt} />}
              </dt>
              <dd className="text-muted-foreground">{t(row.label)}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
