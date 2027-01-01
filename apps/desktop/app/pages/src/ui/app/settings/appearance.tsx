import { ArrowLeft, ArrowRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { type ReactNode, useState } from 'react';
import { APP_ROWS } from '../../../../../src/shared/apps/rows';
import type { LookState } from '../../../../../src/shared/theme/calls';
import type { IconId } from '../../../../../src/shared/theme/icons';
import {
  LANGUAGE_CHOICES,
  MODES,
  type OwnId,
  type Recipe,
  TEXT_SIZES,
  type ThemeId,
} from '../../../../../src/shared/theme/look';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { ViewSwitch } from '../../components/view-switch';
import { LANGUAGES, useI18n } from '../../i18n';
import { storedCalm, storedTextSize } from '../../reading';
import { useLook, useLookActions } from '../look/look-api';
import { ThemeChoices } from '../look/theme-choices';
import { AppIconChoices, BadgeRow, someOf } from './app-icon';
import { SettingsColumn } from './column';
import { Customize } from './customize';
import { changesOf, type USUAL, usualOf } from './look-defaults';
import { SidebarMode } from './sidebar-mode';
import { ThemeMaker } from './theme-maker';
import { Themes } from './themes';
import { useRestored } from './undo-restore';

const FEW_THEMES: readonly ThemeId[] = [
  'sorbet',
  'matcha',
  'blueberry',
  'night-sky',
];
/** First the ones that the apps come with. */
const FEW_ICONS: readonly IconId[] = [
  'light',
  'night-sky',
  'neon',
  'blueprint',
  'peach',
  'sunrise',
];

/** A page inside this one. The way back leads to where it was opened, and the keyboard goes along. */
export function Inside({
  title,
  back,
  onBack,
  action,
  children,
}: {
  title: string;
  back: string;
  onBack: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <SettingsColumn>
      <div className="settings-inside">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          autoFocus
          aria-label={back}
          title={back}
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <h2 className="min-w-0 flex-1 font-semibold text-xl tracking-tight">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </SettingsColumn>
  );
}

export function ModeSwitch() {
  const { t } = useI18n();
  const look = useLook();
  const { choose } = useLookActions();
  return (
    <ViewSwitch
      label={t('appearance.mode')}
      value={look?.mode ?? 'system'}
      onChange={(mode) => choose({ mode })}
      options={MODES.map((value) => ({
        value,
        label: t(`appearance.mode.${value}`),
      }))}
    />
  );
}

function All({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="settings-all"
      onClick={onClick}
    >
      {children}
      <ArrowRight aria-hidden="true" />
    </Button>
  );
}

export type Making = { id: OwnId | null; recipe: Recipe };

/** Settings, Appearance: one look for the whole app. Each choice counts at once and stays on this Mac. */
export default function Appearance({ part }: { part?: string }) {
  const { t } = useI18n();
  const look = useLook();
  const { choose } = useLookActions();
  const [at, setAt] = useState<'themes' | 'icons' | null>(
    part === 'themes' || part === 'icons' ? part : null
  );
  /** What Undo goes back to. */
  const [before, setBefore] = useState<Pick<
    LookState,
    'theme' | 'edit'
  > | null>(null);
  const undo = () => {
    if (!before) return;
    choose({ theme: before.theme });
    if (before.edit) choose({ edit: before.edit });
    setBefore(null);
  };
  const [making, setMaking] = useState<Making | null>(null);
  const now = look && {
    ...look,
    textSize: look.textSize ?? storedTextSize(),
    language: look.language ?? ('system' as const),
    calm: look.calm ?? storedCalm(),
  };
  const sayRestored = useRestored(now, choose);
  if (!look || !now) return null;
  if (making)
    return (
      <ThemeMaker
        making={making}
        onDone={() => {
          setMaking(null);
          setAt('themes');
        }}
      />
    );
  if (at === 'themes')
    return <Themes look={look} onBack={() => setAt(null)} onMake={setMaking} />;
  if (at === 'icons' && look.icon)
    return (
      <Inside
        title={t('appearance.icon')}
        back={t('appearance.title')}
        onBack={() => setAt(null)}
      >
        <AppIconChoices />
      </Inside>
    );

  const { textSize, language, calm } = now;
  const usual = usualOf(now);
  const changes = changesOf(now);
  const restore = () => {
    for (const change of changes) choose(change.usual);
    setBefore(null);
    sayRestored(changes, {
      done: t('appearance.restored'),
      undo: t('app.undo'),
    });
  };
  /** The Dock shows this icon only while the app is open. */
  const isOther = look.icon !== look.packedIcon || look.badge === true;
  /** The arrow of one setting, while it is not as it comes. */
  const reset = (name: string, key: keyof typeof USUAL) =>
    now[key] !== usual[key] && {
      name,
      run: () => choose({ [key]: usual[key] }),
    };

  return (
    <SettingsColumn restore={{ isDefault: changes.length === 0, run: restore }}>
      <SettingsSection title={t('appearance.display')}>
        <SettingsRow
          label={t('appearance.mode')}
          reset={reset(t('appearance.mode'), 'mode')}
        >
          <ModeSwitch />
        </SettingsRow>
        <SettingsRow
          label={t('appearance.textSize')}
          reset={reset(t('appearance.textSize'), 'textSize')}
        >
          <ViewSwitch
            label={t('appearance.textSize')}
            value={textSize}
            onChange={(size) => choose({ textSize: size })}
            options={TEXT_SIZES.map((value) => ({ value, label: `${value}%` }))}
          />
        </SettingsRow>
        <SettingsRow
          label={t('appearance.language')}
          reset={reset(t('appearance.language'), 'language')}
        >
          <Select
            value={language}
            onValueChange={(value) => {
              const next = LANGUAGE_CHOICES.find((id) => id === value);
              if (next) choose({ language: next });
            }}
          >
            <SelectTrigger
              aria-label={t('appearance.language')}
              className="w-44"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGE_CHOICES.map((value) => (
                <SelectItem key={value} value={value}>
                  {LANGUAGES.find(({ id }) => id === value)?.label ??
                    t('appearance.language.system')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow
          label={t('appearance.cursor')}
          reset={reset(t('appearance.cursor'), 'cursor')}
        >
          <ViewSwitch<LookState['cursor']>
            label={t('appearance.cursor')}
            value={now.cursor}
            onChange={(cursor) => choose({ cursor })}
            options={[
              { value: 'pointer', label: t('appearance.pointer') },
              { value: 'default', label: t('appearance.defaultCursor') },
            ]}
          />
        </SettingsRow>
        <SettingsRow
          label={t('appearance.calm')}
          reset={reset(t('appearance.calm'), 'calm')}
        >
          <Switch
            aria-label={t('appearance.calm')}
            checked={calm}
            onCheckedChange={(on) => choose({ calm: on })}
          />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title={t('appearance.theme')}
        action={
          <div className="flex gap-1">
            {before && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="settings-all"
                onClick={undo}
              >
                {t('app.undo')}
              </Button>
            )}
            <All onClick={() => setAt('themes')}>
              {t('appearance.allThemes')}
            </All>
          </div>
        }
      >
        <SettingsRow wide>
          <ThemeChoices
            label={t('appearance.theme')}
            ids={someOf(FEW_THEMES, look.theme)}
            look={look}
            onChosen={setBefore}
          />
        </SettingsRow>
        <Customize
          look={look}
          onEdited={() => setBefore({ theme: look.theme, edit: null })}
          onReset={() => setBefore(null)}
          onSave={(recipe) => setMaking({ id: null, recipe })}
        />
      </SettingsSection>
      {look.icon && (
        <SettingsSection
          title={t('appearance.icon')}
          action={
            <All onClick={() => setAt('icons')}>{t('appearance.allIcons')}</All>
          }
        >
          <SettingsRow wide hint={isOther && t('appearance.closedIcon')}>
            <AppIconChoices ids={someOf(FEW_ICONS, look.icon)} />
          </SettingsRow>
          <BadgeRow />
        </SettingsSection>
      )}
      <SettingsSection title={t('appearance.sidebar')}>
        <SidebarMode />
        <SettingsRow
          label={t('appearance.appRows')}
          hint={t('appearance.appRowsHint')}
          reset={reset(t('appearance.appRows'), 'appRows')}
        >
          <ViewSwitch
            label={t('appearance.appRows')}
            value={`${look.appRows}`}
            onChange={(value) => {
              const appRows = APP_ROWS.find((rows) => `${rows}` === value);
              if (appRows) choose({ appRows });
            }}
            options={APP_ROWS.map((rows) => ({
              value: `${rows}`,
              label: rows === 'all' ? t('appearance.appRowsAll') : `${rows}`,
            }))}
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsColumn>
  );
}
