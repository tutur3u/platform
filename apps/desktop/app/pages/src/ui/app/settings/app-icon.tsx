import { Switch } from '@tuturuuu/ui/switch';
import { ICON_IDS, type IconId } from '../../../../../src/shared/theme/icons';
import { SettingsRow } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { ChoiceGrid } from '../look/choice-grid';
import { useIcons, useLook, useLookActions } from '../look/look-api';

/** The icon in the Dock. Null where the app cannot change it. */
export function AppIconChoices({
  ids = ICON_IDS,
}: {
  ids?: readonly IconId[];
}) {
  const { t } = useI18n();
  const look = useLook();
  const icons = useIcons(look?.badge ?? true);
  const { choose } = useLookActions();
  if (!look?.icon) return null;
  return (
    <ChoiceGrid
      label={t('appearance.icon')}
      ids={ids}
      chosen={look.icon}
      columns={6}
      nameOf={(id) => t(`appearance.icon.${id}`)}
      picture={(id) => (
        <img
          src={icons?.find((icon) => icon.id === id)?.picture}
          alt=""
          width={72}
          height={72}
          className="size-18 object-contain"
          draggable={false}
        />
      )}
      onChoose={(icon) => choose({ icon })}
    />
  );
}

/** Whether the icon has the sign of the app's channel. Nothing where the app has no other icons. */
export function BadgeRow() {
  const { t } = useI18n();
  const look = useLook();
  const { choose } = useLookActions();
  if (!look?.icon || look.badge === null) return null;
  const name = t('appearance.badge');
  return (
    <SettingsRow
      label={name}
      hint={t('appearance.badgeHint')}
      reset={!look.badge && { name, run: () => choose({ badge: true }) }}
    >
      <Switch
        aria-label={name}
        checked={look.badge}
        onCheckedChange={(badge) => choose({ badge })}
      />
    </SettingsRow>
  );
}

/** The icons beside the themes, with the chosen one always among them. */
export const someOf = <Id extends string>(
  few: readonly Id[],
  chosen: Id | null
): readonly Id[] =>
  !chosen || few.includes(chosen) ? few : [...few.slice(0, -1), chosen];
