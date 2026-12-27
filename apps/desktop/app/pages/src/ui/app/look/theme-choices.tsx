import type { LookState } from '../../../../../src/shared/theme/calls';
import { drawnFor, type ThemeId } from '../../../../../src/shared/theme/look';
import { isReadyId } from '../../../../../src/shared/theme/ready';
import { useI18n } from '../../i18n';
import { ChoiceGrid } from './choice-grid';
import { useIsDark } from './is-dark';
import { useLookActions } from './look-api';
import { ThemePicture } from './theme-picture';

/** The name that a person gave, or the translated one of a ready theme. */
export function useThemeName(own: LookState['own']) {
  const { t } = useI18n();
  return (id: ThemeId) =>
    isReadyId(id)
      ? t(`appearance.theme.${id}`)
      : (own.find((mine) => mine.id === id)?.name ?? '');
}

export function ThemeChoices({
  label,
  ids,
  look,
  onChosen,
  beside,
}: {
  label: string;
  ids: readonly ThemeId[];
  look: LookState;
  /** Hears what was chosen before. */
  onChosen?: (before: Pick<LookState, 'theme' | 'edit'>) => void;
  beside?: (id: ThemeId, tabIndex: number | undefined) => React.ReactNode;
}) {
  const dark = useIsDark();
  const { t } = useI18n();
  const nameOf = useThemeName(look.own);
  const { choose } = useLookActions();
  return (
    <ChoiceGrid
      {...{ label, ids, beside }}
      chosen={look.theme}
      columns={4}
      nameOf={(id, isChosen) =>
        isChosen && look.edit
          ? t('appearance.edited', { name: nameOf(id) })
          : nameOf(id)
      }
      picture={(id, isChosen) => (
        <ThemePicture
          drawn={drawnFor(
            { theme: id, own: look.own, edit: isChosen ? look.edit : null },
            dark
          )}
        />
      )}
      onChoose={(theme) => {
        onChosen?.({ theme: look.theme, edit: look.edit });
        choose({ theme });
      }}
    />
  );
}
