import { Button } from '@tuturuuu/ui/button';
import type { LookState } from '../../../../../src/shared/theme/calls';
import {
  type Edit,
  MOST_OWN,
  NAME_LENGTH,
  nearRecipe,
  type Recipe,
} from '../../../../../src/shared/theme/look';
import { CORNERS, FONTS } from '../../../../../src/shared/theme/ready';
import { More } from '../../components/setting-parts';
import { SettingsRow } from '../../components/settings-section';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { useLookActions } from '../look/look-api';
import { useThemeName } from '../look/theme-choices';
import { Colours, GROUND_IDS, GROUNDS, MAIN_IDS, MAINS } from './colours';

/** Changes the chosen theme at once in the whole app. It takes no place among a person's own until they save it. */
export function Customize({
  look,
  onEdited,
  onReset,
  onSave,
}: {
  look: LookState;
  onEdited: () => void;
  onReset: () => void;
  onSave: (recipe: Recipe) => void;
}) {
  const { t } = useI18n();
  const { choose } = useLookActions();
  const nameOf = useThemeName(look.own);
  const base = nearRecipe(look.theme, look.own);
  const now = { ...base, ...look.edit };
  const full = look.own.length >= MOST_OWN;
  const set = (change: Edit) => {
    // What is as in the theme itself is no change.
    const left = Object.entries({ ...look.edit, ...change }).filter(
      ([name, value]) => base[name as keyof Edit] !== value
    );
    choose({ edit: left.length ? Object.fromEntries(left) : null });
    if (left.length) onEdited();
    else onReset();
  };
  /** The arrow of one part of the theme, while it is not as the theme has it. */
  const reset = (name: string, key: keyof Edit) =>
    now[key] !== base[key] && { name, run: () => set({ [key]: base[key] }) };
  return (
    <More label={t('appearance.customize')}>
      <SettingsRow
        label={t('appearance.main')}
        reset={reset(t('appearance.main'), 'main')}
      >
        <Colours
          label={t('appearance.main')}
          ready={MAIN_IDS}
          value={now.main}
          other={false}
          nameOf={(hex) => t(`appearance.colour.${MAINS[hex]}`)}
          onChange={(main) => main && set({ main })}
        />
      </SettingsRow>
      <SettingsRow
        label={t('appearance.background')}
        reset={reset(t('appearance.background'), 'background')}
      >
        <Colours
          label={t('appearance.background')}
          ready={GROUND_IDS}
          value={now.background}
          none={t('appearance.none')}
          other={false}
          nameOf={(hex) => t(`appearance.colour.${GROUNDS[hex]}`)}
          onChange={(background) => set({ background })}
        />
      </SettingsRow>
      <SettingsRow
        label={t('appearance.corners')}
        reset={reset(t('appearance.corners'), 'corners')}
      >
        <ViewSwitch
          label={t('appearance.corners')}
          value={now.corners}
          onChange={(corners) => set({ corners })}
          options={CORNERS.map((value) => ({
            value,
            label: t(`appearance.corners.${value}`),
          }))}
        />
      </SettingsRow>
      <SettingsRow
        label={t('appearance.font')}
        reset={reset(t('appearance.font'), 'font')}
      >
        <ViewSwitch
          label={t('appearance.font')}
          value={now.font}
          onChange={(font) => set({ font })}
          options={FONTS.map((value) => ({
            value,
            label: t(`appearance.font.${value}`),
          }))}
        />
      </SettingsRow>
      {look.edit && (
        <SettingsRow
          label={t('appearance.edited', { name: nameOf(look.theme) })}
          hint={full && t('appearance.full', { n: MOST_OWN })}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => {
              const name = t('appearance.copyOf', {
                name: nameOf(look.theme),
              });
              onSave({ ...now, name: name.slice(0, NAME_LENGTH) });
            }}
          >
            {t('appearance.saveNew')}
          </Button>
        </SettingsRow>
      )}
    </More>
  );
}
