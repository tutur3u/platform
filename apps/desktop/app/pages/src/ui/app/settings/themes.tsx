import {
  Copy,
  Download,
  Ellipsis,
  Pencil,
  Plus,
  Trash2,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { LookState } from '../../../../../src/shared/theme/calls';
import {
  isOwnId,
  MOST_OWN,
  nearRecipe,
  type Recipe,
  type ThemeId,
} from '../../../../../src/shared/theme/look';
import { groupOfTheme, READY_IDS } from '../../../../../src/shared/theme/ready';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import { useLookActions } from '../look/look-api';
import { ThemeChoices, useThemeName } from '../look/theme-choices';
import { Inside, type Making, ModeSwitch } from './appearance';

const GROUPS = ['soft', 'colourful', 'classic'] as const;

/** What a new theme starts from. */
export const FRESH = {
  main: '#2f55c4',
  background: '#cfe0ff',
  corners: 'round',
  font: 'nunito',
} as const;

/** Every theme: a person's own first, then the ready ones by kind. */
export function Themes({
  look,
  onBack,
  onMake,
}: {
  look: LookState;
  onBack: () => void;
  onMake: (making: Making) => void;
}) {
  const { t } = useI18n();
  const nameOf = useThemeName(look.own);
  const { save, remove, bringIn, takeOut, choose } = useLookActions();
  const full = look.own.length >= MOST_OWN;

  /** The choices behind a theme. A ready one is only near them. */
  const recipeOf = (id: ThemeId): Recipe => {
    const name = t('appearance.copyOf', { name: nameOf(id) }).slice(0, 40);
    return { name, ...nearRecipe(id, look.own) };
  };
  const importOne = async () => {
    const recipe = await bringIn();
    if (recipe === false) toast.error(t('appearance.notATheme'));
    // It is shown first, and kept only after Save.
    else if (recipe) onMake({ id: null, recipe });
  };
  const removeOne = async (id: ThemeId) => {
    const mine = look.own.find((own) => own.id === id);
    if (!mine) return;
    const wasChosen = look.theme === id;
    const { id: own, ...recipe } = mine;
    if ((await remove(own)) === undefined) return;
    toast(t('appearance.removed', { name: mine.name }), {
      action: {
        label: t('app.undo'),
        onClick: () => {
          void save(own, recipe).then((saved) => {
            if (saved && wasChosen) choose({ theme: saved });
          });
        },
      },
    });
  };

  const menu = (id: ThemeId, tabIndex: number | undefined) => {
    const own = isOwnId(id) ? id : null;
    const name = nameOf(id);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="outline"
            tabIndex={tabIndex}
            aria-label={t('appearance.actions', { name })}
            className="absolute top-2 right-2 size-7 bg-card opacity-0 focus-visible:opacity-100 group-hover/themes:opacity-100 data-[state=open]:opacity-100"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {own && (
            <DropdownMenuItem
              onSelect={() => {
                const mine = look.own.find((each) => each.id === own);
                if (mine) {
                  const { id: _, ...recipe } = mine;
                  onMake({ id: own, recipe });
                }
              }}
            >
              <Pencil aria-hidden="true" />
              {t('appearance.edit')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={full}
            onSelect={() => onMake({ id: null, recipe: recipeOf(id) })}
          >
            <Copy aria-hidden="true" />
            {t('appearance.duplicate')}
          </DropdownMenuItem>
          {own && (
            <DropdownMenuItem onSelect={() => void takeOut(own)}>
              <Download aria-hidden="true" />
              {t('appearance.export')}
            </DropdownMenuItem>
          )}
          {own && (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => void removeOne(own)}
            >
              <Trash2 aria-hidden="true" />
              {t('app.delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <Inside
      title={t('appearance.themes')}
      back={t('appearance.title')}
      onBack={onBack}
      action={<ModeSwitch />}
    >
      <section className="settings-gallery group/themes">
        <div className="settings-gallery-head">
          <h3>{t('appearance.group.yours')}</h3>
          <Button
            type="button"
            variant="outline"
            disabled={full}
            onClick={() => onMake({ id: null, recipe: { name: '', ...FRESH } })}
          >
            <Plus aria-hidden="true" />
            {t('appearance.make')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={full}
            onClick={() => void importOne()}
          >
            {t('appearance.import')}
          </Button>
        </div>
        {full && (
          <p className="text-muted-foreground text-sm">
            {t('appearance.full', { n: MOST_OWN })}
          </p>
        )}
        {look.own.length > 0 && (
          <ThemeChoices
            label={t('appearance.group.yours')}
            ids={look.own.map(({ id }) => id)}
            look={look}
            beside={menu}
          />
        )}
      </section>
      {GROUPS.map((group) => (
        <section key={group} className="settings-gallery group/themes">
          <h3>{t(`appearance.group.${group}`)}</h3>
          <ThemeChoices
            label={t(`appearance.group.${group}`)}
            ids={READY_IDS.filter((id) => groupOfTheme(id) === group)}
            look={look}
            beside={menu}
          />
        </section>
      ))}
    </Inside>
  );
}
