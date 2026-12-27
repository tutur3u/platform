import { ALargeSmall, Contrast, Monitor, Moon, Sun, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { lookExtras, lookName, useLooks } from '../looks';
import { TEXT_SIZES, type TextSize } from '../reading';
import { applyTextSize, applyTheme, chooseLook, deleteLook, type NamedLook, THEMES } from '../theme';
import { LookCustomize } from './look-customize';
import { LookGallery } from './look-gallery';
import { Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { ViewSwitch } from './view-switch';

const MODE_ICONS = { system: Monitor, light: Sun, dark: Moon };

/** Light or dark and the text size, which no look changes. */
function DisplaySettings() {
  const { t } = useI18n();
  const { now } = useLooks();
  const [pointed, setPointed] = useState<TextSize>();
  return (
    <SettingsSection title={t('looks.display')}>
      <div className="look-display">
        <Setting icon={Contrast} label={t('settings.theme')}>
          <ViewSwitch label={t('settings.theme')} value={now.theme} onChange={applyTheme}
            options={THEMES.map((value) => { const Mark = MODE_ICONS[value]; return { value, label: t(`theme.${value}`), icon: <Mark aria-hidden="true" /> }; })} />
        </Setting>
        <Setting icon={ALargeSmall} label={t('settings.textSize')}>
          <ViewSwitch label={t('settings.textSize')} value={now.textSize} onChange={applyTextSize} onPoint={setPointed}
            options={TEXT_SIZES.map((value) => ({ value, label: `${value}%` }))} />
        </Setting>
      </div>
      <p className="look-sample" data-size={pointed ?? now.textSize}><span>{t('looks.sample')}</span></p>
    </SettingsSection>
  );
}

function LookSettings() {
  const { t } = useI18n();
  const { now, mode, looks, saved, look: chosen, edited } = useLooks();
  const [open, setOpen] = useState(false);
  // The last change, until the next one: what it was, and the way back.
  const [last, setLast] = useState<{ text: string; look?: NamedLook; undo?: () => void }>();
  const box = useRef<HTMLDivElement>(null);
  // A button that did its work goes away; the chosen card is where the keyboard goes on.
  const back = () => requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.look-pick[aria-pressed="true"]')?.focus());

  const pick = (look: NamedLook) => setLast({ look, text: t('looks.on', { name: lookName(t, look) }), undo: chooseLook(look) });
  const extras = last?.look && last.look.id === chosen.id ? lookExtras(last.look, now) : {};
  const also = [extras.theme && t(`theme.${extras.theme}`), extras.textSize && `${extras.textSize}%`].filter(Boolean).join(', ');

  return (
    <SettingsSection title={t('settings.look')} action={
      <div className="look-actions">
        <span role="status" className="sr-only">{last?.text}</span>
        {also && <Button type="button" size="sm" variant="outline" onClick={() => {
          const { theme, textSize } = now;
          setLast({ ...last!, undo: () => { last!.undo?.(); applyTheme(theme); applyTextSize(textSize); } });
          if (extras.theme) applyTheme(extras.theme);
          if (extras.textSize) applyTextSize(extras.textSize);
          back();
        }}>{t('looks.also', { what: also })}</Button>}
        {last?.undo && <Button type="button" size="sm" variant="ghost" onClick={() => { last.undo?.(); setLast(undefined); back(); }}>
          <Undo2 aria-hidden="true" />{t('app.undo')}</Button>}
      </div>
    }>
      <div ref={box}>
        <LookGallery looks={looks} chosen={chosen} edited={edited} now={now} mode={mode} open={open} onOpenChange={setOpen} onPick={pick}
          onDelete={(look) => { setLast({ text: t('looks.deleted', { name: lookName(t, look) }), undo: deleteLook(look.id) }); back(); }} />
        {open && <LookCustomize edited={edited} now={now} saved={saved} onReset={() => { pick(chosen); back(); }}
          onSaved={(name) => { setLast({ text: t('looks.saved', { name }) }); setOpen(false); back(); }} />}
      </div>
    </SettingsSection>
  );
}

export function ThemeSettings() {
  return <><DisplaySettings /><LookSettings /></>;
}
