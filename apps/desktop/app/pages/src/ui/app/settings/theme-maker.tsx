import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type ReactNode, useId, useState } from 'react';
import { drawnOwn, movedMain } from '../../../../../src/shared/theme/derive';
import { NAME_LENGTH, type Recipe } from '../../../../../src/shared/theme/look';
import {
  CORNERS,
  type Drawn,
  FONTS,
} from '../../../../../src/shared/theme/ready';
import { FONT_FAMILY, tokensOf } from '../../../../../src/shared/theme/tokens';
import { useI18n } from '../../i18n';
import { Choices } from '../look/choices';
import { useLookActions } from '../look/look-api';
import { Inside, type Making } from './appearance';
import { Colours, GROUND_IDS, GROUNDS, MAIN_IDS, MAINS } from './colours';

const ROUND = { straight: 3, slight: 9, round: 18 };

/** A small page of the app in the theme, before anything is saved. */
function Preview({ drawn, label }: { drawn: Drawn; label: string }) {
  const { t } = useI18n();
  const { colours: c, font } = drawn;
  const {
    '--radius': field,
    '--radius-xl': card,
    '--sorbet-control-radius': button,
  } = tokensOf(drawn) as Record<string, string>;
  const row = 'block truncate px-2.5 py-1.5';
  return (
    <div
      role="img"
      aria-label={label}
      className="flex min-h-52 overflow-hidden rounded-2xl border text-sm"
      style={{
        background: c.surface,
        color: c.ink,
        borderColor: c.hairline,
        fontFamily: FONT_FAMILY[font],
      }}
    >
      <div className="w-[28%] shrink-0 p-3" style={{ background: c.ground }}>
        <b className={row}>{t('appearance.sample.app')}</b>
        <span
          className={`${row} font-bold`}
          style={{ background: c.soft, borderRadius: field }}
        >
          {t('appearance.sample.home')}
        </span>
        <span className={row} style={{ color: c.muted }}>
          {t('appearance.sample.tasks')}
        </span>
        <span className={row} style={{ color: c.muted }}>
          {t('appearance.sample.calendar')}
        </span>
      </div>
      <div className="min-w-0 flex-1 space-y-2.5 p-4">
        <b className="block text-base">{t('appearance.sample.hello')}</b>
        <div
          className="border p-3"
          style={{
            background: c.card,
            borderColor: c.hairline,
            borderRadius: card,
          }}
        >
          <b className="block">{t('appearance.sample.title')}</b>
          <span style={{ color: c.muted }}>{t('appearance.sample.text')}</span>
        </div>
        <div className="flex gap-2">
          <span
            className="min-w-0 flex-1 truncate border px-3 py-1.5"
            style={{
              borderColor: c.field,
              color: c.muted,
              borderRadius: field,
            }}
          >
            {t('appearance.sample.find')}
          </span>
          <b
            className="shrink-0 px-3.5 py-1.5"
            style={{
              background: c.accent,
              color: c.accentInk,
              borderRadius: button,
            }}
          >
            {t('appearance.sample.new')}
          </b>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h3 className="font-bold text-sm">{label}</h3>
      {children}
      <p
        role="status"
        className="min-h-5 text-muted-foreground text-sm empty:min-h-0"
      >
        {hint}
      </p>
    </div>
  );
}

const option = (on: boolean) =>
  `grid h-12 place-items-center rounded-xl border px-2 ${on ? 'border-foreground ring-1 ring-foreground font-bold' : 'border-input'}`;

/** Make your own: a few choices, and the app works out every other colour. Nothing else changes before Save. */
export function ThemeMaker({
  making,
  onDone,
}: {
  making: Making;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const { save, choose } = useLookActions();
  const [recipe, setRecipe] = useState<Recipe>(making.recipe);
  const [saving, setSaving] = useState(false);
  const name = useId();
  const set = (change: Partial<Recipe>) =>
    setRecipe((now) => ({ ...now, ...change }));
  const moved = movedMain(recipe);
  const store = async () => {
    setSaving(true);
    const id = await save(making.id, {
      ...recipe,
      name: recipe.name.trim() || t('appearance.mine'),
    });
    setSaving(false);
    if (!id) return;
    choose({ theme: id });
    onDone();
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!saving) void store();
      }}
    >
      <Inside
        title={t(making.id ? 'appearance.edit' : 'appearance.make')}
        back={t('appearance.themes')}
        onBack={onDone}
        action={
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={
                JSON.stringify(recipe) === JSON.stringify(making.recipe)
              }
              onClick={() => setRecipe(making.recipe)}
            >
              {t('appearance.reset')}
            </Button>
            <Button type="submit" disabled={saving}>
              {t('app.save')}
            </Button>
          </div>
        }
      >
        <div className="grid gap-6 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={name} className="block font-bold text-sm">
                {t('appearance.name')}
              </label>
              <Input
                id={name}
                value={recipe.name}
                maxLength={NAME_LENGTH}
                placeholder={t('appearance.mine')}
                autoComplete="off"
                onChange={(event) => set({ name: event.target.value })}
              />
            </div>
            <Field
              label={t('appearance.main')}
              hint={moved && t(`appearance.${moved}`)}
            >
              <Colours
                label={t('appearance.main')}
                ready={MAIN_IDS}
                value={recipe.main}
                nameOf={(hex) => t(`appearance.colour.${MAINS[hex]}`)}
                onChange={(main) => main && set({ main })}
              />
            </Field>
            <Field label={t('appearance.background')}>
              <Colours
                label={t('appearance.background')}
                ready={GROUND_IDS}
                value={recipe.background}
                none={t('appearance.none')}
                nameOf={(hex) => t(`appearance.colour.${GROUNDS[hex]}`)}
                onChange={(background) => set({ background })}
              />
            </Field>
            <Field label={t('appearance.corners')}>
              <Choices
                label={t('appearance.corners')}
                ids={CORNERS}
                chosen={recipe.corners}
                onChoose={(corners) => set({ corners })}
                className="grid grid-cols-3 gap-2"
              >
                {(id, on) => (
                  <span className={option(on)}>
                    <span
                      aria-hidden="true"
                      className="size-5 border-foreground border-t-2 border-l-2"
                      style={{ borderTopLeftRadius: ROUND[id] }}
                    />
                    <span className="sr-only">
                      {t(`appearance.corners.${id}`)}
                    </span>
                  </span>
                )}
              </Choices>
            </Field>
            <Field label={t('appearance.font')}>
              <Choices
                label={t('appearance.font')}
                ids={FONTS}
                chosen={recipe.font}
                onChoose={(font) => set({ font })}
                className="grid grid-cols-4 gap-2"
              >
                {(id, on) => (
                  <span
                    className={`${option(on)} truncate text-sm`}
                    style={{ fontFamily: FONT_FAMILY[id] }}
                  >
                    {t(`appearance.font.${id}`)}
                  </span>
                )}
              </Choices>
            </Field>
          </div>
          <div className="space-y-4">
            <Preview
              drawn={drawnOwn(recipe, false)}
              label={t('appearance.preview.light')}
            />
            <Preview
              drawn={drawnOwn(recipe, true)}
              label={t('appearance.preview.dark')}
            />
          </div>
        </div>
      </Inside>
    </form>
  );
}
