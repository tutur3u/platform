import React, { useState, useSyncExternalStore } from 'react';
import { getMessages, type Locale } from '../../l10n';
import type { Appearance, AppearanceStore } from '../../state/appearance-store';
import { ListRow, Section } from '../../ui';
import { type Choice, ChoiceSheet, labelOf } from './ChoiceSheet';

/** The language and the light or dark look of the app on this phone. */
export function AppearanceSection({
  appearance,
  locale,
}: {
  readonly appearance: AppearanceStore;
  readonly locale: Locale;
}) {
  const m = getMessages(locale);
  const { language, theme } = useSyncExternalStore(
    appearance.subscribe,
    appearance.getSnapshot
  );
  const [open, setOpen] = useState<keyof Appearance | null>(null);
  const [failed, setFailed] = useState(false);

  const show = (setting: keyof Appearance) => () => {
    setFailed(false);
    setOpen(setting);
  };
  const close = () => setOpen(null);
  const choose = (change: Partial<Appearance>) => {
    if (appearance.choose(change)) close();
    else setFailed(true);
  };

  // Each language has its own name, so that it is found from any other one.
  const languages: readonly Choice<Appearance['language']>[] = [
    {
      value: 'auto',
      label: m.settingsLanguageSystem,
      description: m.settingsLanguageSystemDescription,
    },
    { value: 'en', label: getMessages('en').settingsLanguageEnglish },
    { value: 'vi', label: getMessages('vi').settingsLanguageVietnamese },
  ];
  const themes: readonly Choice<Appearance['theme']>[] = [
    {
      value: 'auto',
      label: m.settingsLanguageSystem,
      description: m.settingsThemeSystemDescription,
    },
    { value: 'light', label: m.settingsThemeLight },
    { value: 'dark', label: m.settingsThemeDark },
  ];
  const shared = {
    saving: false,
    problem: failed ? m.appearanceNotKept : null,
    locale,
    onClose: close,
  };
  return (
    <>
      <Section>
        <ListRow
          testID="setting-language"
          title={m.settingsLanguage}
          subtitle={labelOf(languages, language)}
          showChevron
          divider
          onPress={show('language')}
        />
        <ListRow
          testID="setting-theme"
          title={m.settingsAppearance}
          subtitle={labelOf(themes, theme)}
          showChevron
          onPress={show('theme')}
        />
      </Section>
      <ChoiceSheet
        {...shared}
        visible={open === 'language'}
        title={m.settingsLanguage}
        choices={languages}
        selected={language}
        onChoose={(next) => choose({ language: next })}
      />
      <ChoiceSheet
        {...shared}
        visible={open === 'theme'}
        title={m.settingsAppearance}
        choices={themes}
        selected={theme}
        onChoose={(next) => choose({ theme: next })}
      />
    </>
  );
}
