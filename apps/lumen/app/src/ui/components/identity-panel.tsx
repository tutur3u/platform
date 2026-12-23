import { useNavigate } from '@tanstack/react-router';
import { X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useId, useRef, useState } from 'react';
import { cleanName } from '../../mind/names';
import { IDENTITY_NAMES } from '../../mind/types';
import { useIdentity } from '../identity';
import { useI18n } from '../i18n';
import { ContactPicker } from './contact-picker';
import { Panel } from './panel';
import { RecordLink } from './record-link';

/** On the profile: which contact the person is, the names they go by, and what looking for those names came to. */
export function IdentityPanel() {
  const { t } = useI18n();
  const id = useId();
  const navigate = useNavigate();
  const { identity, me, busy, save } = useIdentity();
  const [choosing, setChoosing] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  if (!identity) return null;
  const { names, result, checking } = identity;
  const add = async () => {
    const parts = typed.split(',').map((part) => part.trim()).filter(Boolean);
    if (!parts.length || busy) return;
    const cleaned = parts.map(cleanName);
    if (cleaned.includes(undefined)) { setProblem(t('identity.invalid')); return; }
    const next = [...new Map([...names, ...cleaned as string[]].map((name) => [name.toLowerCase(), name])).values()];
    if (next.length > IDENTITY_NAMES) { setProblem(t('identity.full', { n: IDENTITY_NAMES })); return; }
    if (await save({ names: next })) setTyped('');
  };
  const state = checking ? t('identity.checking')
    : !me ? names.length ? t('identity.needContact') : ''
      : !names.length ? t('identity.needName')
        : result ? [t('identity.checked', { n: result.records, found: result.found }), result.partial && t('identity.partial'), result.waiting > 0 && t('identity.waiting', { n: result.waiting }),
          result.linked > 0 && t('identity.linked', { n: result.linked }), result.more > 0 && t('identity.more', { n: result.more })].filter(Boolean).join(' ') : '';
  return (
    <Panel title={t('identity.title')} hint={t('identity.hint')}>
      <div className="space-y-1.5">
        <h3 className="font-medium text-sm">{t('identity.contact')}</h3>
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          {me && <RecordLink record={me} className="text-sm" />}
          <Popover open={choosing} onOpenChange={setChoosing}>
            <PopoverTrigger asChild><Button type="button" size="sm" variant="outline" disabled={busy}>{t(me ? 'identity.change' : 'identity.choose')}</Button></PopoverTrigger>
            <PopoverContent className="w-80 max-w-[calc(100vw-1rem)] p-0" align="start">
              <ContactPicker onPick={(choice) => { setChoosing(false); void save(choice); }} />
            </PopoverContent>
          </Popover>
          {me && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void save({ record: null })}>{t('identity.clear')}</Button>}
        </div>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={id} className="font-medium text-sm">{t('identity.names')}</label>
        {names.length > 0 && <ul className="flex flex-wrap gap-1.5">
          {names.map((name) => (
            <li key={name} className="max-w-full"><Badge variant="secondary" className="max-w-full gap-1 pr-1">
              <span className="truncate">{name}</span>
              <button type="button" className="rounded-sm p-0.5 hover:bg-foreground/10" aria-label={t('identity.remove', { name })}
                onClick={() => { if (!busy) void save({ names: names.filter((item) => item !== name) }).then(() => input.current?.focus()); }}><X className="size-3" aria-hidden="true" /></button>
            </Badge></li>
          ))}
        </ul>}
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <Input ref={input} id={id} value={typed} autoComplete="off" placeholder="@kimsample" autoCapitalize="none" spellCheck={false} maxLength={200} className="max-w-72" aria-invalid={problem ? true : undefined} aria-describedby={`${id}-hint`}
            onChange={(event) => { setTyped(event.target.value); setProblem(undefined); }} />
          <Button type="submit" variant="outline" aria-disabled={busy || !typed.trim()} className="shrink-0 aria-disabled:opacity-60">{t('identity.add')}</Button>
        </form>
        <p id={`${id}-hint`} role={problem ? 'alert' : undefined} className={problem ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}>{problem ?? t('identity.namesHint')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
        <p role="status" className="text-sm empty:hidden">{state}</p>
        {!checking && Boolean(me && result?.waiting) && <Button type="button" size="sm" variant="outline" onClick={() => void navigate({ to: '/graph', search: { view: 'links' } })}>{t('identity.see')}</Button>}
      </div>
    </Panel>
  );
}
