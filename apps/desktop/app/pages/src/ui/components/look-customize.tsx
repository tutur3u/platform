import { Component, Palette, RotateCcw, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { useI18n } from '../i18n';
import {
  changeColors, DESIGNS, type Look, lookNamed, MAX_LOOK_NAME, MAX_SAVED_LOOKS, PALETTES, type SavedLook, saveLook, storedPalette,
} from '../theme';
import { LookDot } from './look-picture';
import { Setting } from './setting-parts';
import { SettingsRow } from './settings-section';
import { ViewSwitch } from './view-switch';

/** The style and colour of the chosen look, and what to do with a change. */
export function LookCustomize({ edited, now, saved, onReset, onSaved }: {
  edited: boolean; now: Look; saved: readonly SavedLook[]; onReset: () => void; onSaved: (name: string) => void;
}) {
  const { t } = useI18n();
  const color = t(`preset.${now.palette}`);
  return (
    <div id="look-customize" role="group" aria-label={t('looks.customize')} className="divide-y border-t">
      <Setting icon={Component} label={t('looks.style')}>
        <ViewSwitch label={t('looks.style')} value={now.design} options={DESIGNS.map((value) => ({ value, label: t(`design.${value}`) }))}
          onChange={(design) => { if (design !== now.design) changeColors({ design, palette: storedPalette(design) }); }} />
      </Setting>
      <Setting icon={Palette} label={t('looks.color')} hint={color}>
        <div role="group" aria-label={t('looks.color')} className="look-dots">
          {PALETTES[now.design].map((palette) => {
            const name = t(`preset.${palette}`);
            return <button key={palette} type="button" className="look-dot-pick" aria-pressed={palette === now.palette} aria-label={name} title={name}
              onClick={() => { if (palette !== now.palette) changeColors({ design: now.design, palette }); }}>
              <LookDot colors={{ design: now.design, palette }} /></button>;
          })}
        </div>
      </Setting>
      {edited && <Edited now={now} saved={saved} onReset={onReset} onSaved={onSaved} />}
    </div>
  );
}

function Edited({ now, saved, onReset, onSaved }: { now: Look; saved: readonly SavedLook[]; onReset: () => void; onSaved: (name: string) => void }) {
  const { t } = useI18n();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const same = lookNamed(name, saved);
  const full = saved.length >= MAX_SAVED_LOOKS;
  if (naming) return (
    <form className="look-save" onSubmit={(event) => {
      event.preventDefault();
      if (saveLook(name, now)) onSaved(name.trim());
    }}>
      <Input autoFocus autoComplete="off" className="min-w-0 flex-1" value={name} maxLength={MAX_LOOK_NAME} aria-label={t('looks.name')} placeholder={t('looks.name')}
        onChange={(event) => setName(event.target.value)} />
      <Button type="submit" disabled={!name.trim() || (full && !same)}>{t(same ? 'looks.replace' : 'app.save')}</Button>
      <Button type="button" variant="ghost" size="icon" aria-label={t('app.cancel')} title={t('app.cancel')} onClick={() => { setNaming(false); setName(''); }}><X aria-hidden="true" /></Button>
      {full && !same && <p className="basis-full text-muted-foreground text-sm">{t('looks.full', { n: MAX_SAVED_LOOKS })}</p>}
    </form>
  );
  return (
    <SettingsRow label={t('looks.edited')}>
      <Button type="button" size="sm" variant="ghost" onClick={onReset}><RotateCcw aria-hidden="true" />{t('looks.reset')}</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setNaming(true)}>{t('looks.saveNew')}</Button>
    </SettingsRow>
  );
}
