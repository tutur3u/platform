import { Disclosure, DisclosureTitle } from './disclosure';
import { Download } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import { slides } from '../lib/sliding-mark';
import { SettingsRow } from './settings-section';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';
import './setting-parts.css';

export type SettingIcon = (props: { className?: string; 'aria-hidden'?: 'true' }) => ReactNode;

/** A setting as an icon, a short name and its control. The hint is only for what the name cannot say: data, cost or privacy. */
export function Setting({ icon: Mark, label, hint, children }: { icon: SettingIcon; label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <SettingsRow label={
      <span className="setting-name">
        <Mark aria-hidden="true" />
        <span className="min-w-0 wrap-anywhere">
          {label}
          {hint && <span data-slot="settings-row-description" className="block font-normal text-muted-foreground text-sm">{hint}</span>}
        </span>
      </span>
    }>{children}</SettingsRow>
  );
}

/** One of a few choices, all in view: an icon and a word for each. */
export function IconChoices<Value extends string>({ label, value, choices, disabled, onChange }: {
  /** What is chosen here, for screen readers. */
  label: string; value: Value; choices: readonly { value: Value; label: string; icon: SettingIcon }[]; disabled?: boolean; onChange: (value: Value) => void;
}) {
  return (
    <div ref={slides} role="group" aria-label={label} data-segments="" className="flex w-fit max-w-full flex-wrap bg-muted">
      {choices.map(({ value: item, label: name, icon: Mark }) => (
        <Button key={item} type="button" size="sm" variant={item === value ? 'outline' : 'ghost'} aria-pressed={item === value} disabled={disabled}
          onClick={() => { if (item !== value) onChange(item); }}><Mark aria-hidden="true" />{name}</Button>
      ))}
    </div>
  );
}

/** Settings few people change, folded into one row at the end of a card. */
export function More({ label, open, onOpenChange, children }: { label?: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Disclosure className="setting-more" open={open} onToggle={(event) => onOpenChange?.(event.currentTarget.open)}>
      <DisclosureTitle><span>{label ?? t('settings.more')}</span></DisclosureTitle>
      <div className="divide-y border-t">{children}</div>
    </Disclosure>
  );
}

/** One figure to read at a glance, named by an icon and a word. */
export function Tile({ icon: Mark, label, value, children }: { icon: SettingIcon; label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1 rounded-xl border bg-card p-3 wrap-anywhere">
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs"><Mark aria-hidden="true" className="size-3.5 shrink-0" />{label}</p>
      <p className="font-semibold text-xl tabular-nums">{value}</p>
      {children}
    </div>
  );
}

/** Every way to take the shown data out, behind one button. */
export function ExportMenu({ items }: { items: readonly { label: string; icon?: SettingIcon; disabled?: boolean; run: () => void }[] }) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={items.every((item) => item.disabled)}><Download aria-hidden="true" />{t('records.export')}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map(({ label, icon: Mark = Download, disabled, run }) => (
          <DropdownMenuItem key={label} disabled={disabled} onSelect={run}><Mark aria-hidden="true" />{label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
