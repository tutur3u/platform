import { Check, Ellipsis, Pencil, SlidersHorizontal, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { lookName } from '../looks';
import { type Colors, type Look, MAX_LOOK_NAME, type NamedLook, previewColors, renameLook } from '../theme';
import { IconButton } from './icon-fact';
import { LookPicture } from './look-picture';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

/** Long enough that crossing the cards on the way elsewhere changes nothing. */
const REST = 220;

/** Shows a look on the whole page while the pointer or the keyboard rests on its card. */
function usePreview() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shown = useRef(false);
  const point = (colors?: Colors) => {
    clearTimeout(timer.current);
    // Leaving waits for the next event, so going from card to card does not flash the chosen look.
    timer.current = setTimeout(() => {
      if (!colors && !shown.current) return;
      shown.current = Boolean(colors);
      previewColors(colors);
    }, colors ? REST : 0);
  };
  useEffect(() => () => {
    clearTimeout(timer.current);
    if (shown.current) previewColors();
  }, []);
  return point;
}

/** The card an arrow key goes to. The rows follow the width of the page, so they are read from it. */
function nextCard(cards: HTMLElement[], from: HTMLElement, key: string) {
  const at = cards.indexOf(from);
  const top = cards[0]!.getBoundingClientRect().top;
  const row = cards.filter((card) => Math.abs(card.getBoundingClientRect().top - top) < 2).length;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: row, ArrowUp: -row }[key];
  if (key === 'Home') return cards[0];
  if (key === 'End') return cards.at(-1);
  return step ? cards[at + step] : undefined;
}

export function LookGallery({ looks, chosen, edited, now, mode, open, onOpenChange, onPick, onDelete }: {
  looks: readonly NamedLook[]; chosen: NamedLook; edited: boolean; now: Look; mode: 'light' | 'dark';
  /** Whether Customize is open. */
  open: boolean; onOpenChange: (open: boolean) => void;
  onPick: (look: NamedLook) => void; onDelete: (look: NamedLook) => void;
}) {
  const { t } = useI18n();
  const point = usePreview();
  const [focused, setFocused] = useState<string>();
  const [renaming, setRenaming] = useState<NamedLook>();
  // One tab stop for all cards; the arrow keys go between them.
  const stop = looks.some((look) => look.id === focused) ? focused : chosen.id;
  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const from = event.target as HTMLElement;
    if (!from.matches('.look-pick')) return;
    const next = nextCard([...event.currentTarget.querySelectorAll<HTMLElement>('.look-pick')], from, event.key);
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <>
      <ul aria-label={t('settings.look')} className="look-grid" onKeyDown={move} onPointerLeave={() => point()}>
        {looks.map((look) => {
          const on = look.id === chosen.id;
          const colors = on ? now : look;
          const name = lookName(t, look);
          return (
            <li key={look.id} className="look-card" data-chosen={on || undefined}>
              <button type="button" className="look-pick" aria-pressed={on} title={name} tabIndex={look.id === stop ? 0 : -1}
                onPointerEnter={(event) => { if (event.pointerType === 'mouse') point(colors); }}
                onFocus={(event) => { setFocused(look.id); if (event.currentTarget.matches(':focus-visible')) point(colors); }}
                onBlur={() => point()}
                onClick={() => { if (on) onOpenChange(!open); else onPick(look); }}>
                <LookPicture colors={colors} mode={mode} />
                <span className="look-name">{name}</span>
                {on && edited && <span className="look-edited">{t('looks.edited')}</span>}
                {on && <span className="look-tick" aria-hidden="true"><Check /></span>}
              </button>
              <span className="look-tools">
                {on && <IconButton label={t('looks.customize')} icon={SlidersHorizontal} className="size-7" aria-expanded={open}
                  aria-controls={open ? 'look-customize' : undefined} onClick={() => onOpenChange(!open)} />}
                {look.name && <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" size="icon" variant="ghost" className="size-7" tabIndex={look.id === stop ? 0 : -1}
                      aria-label={t('looks.actions', { name })} title={t('looks.actions', { name })}><Ellipsis aria-hidden="true" /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setRenaming(look)}><Pencil aria-hidden="true" />{t('looks.rename')}</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => onDelete(look)}><Trash2 aria-hidden="true" />{t('app.delete')}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>}
              </span>
            </li>
          );
        })}
      </ul>
      <Dialog open={Boolean(renaming)} onOpenChange={(next) => { if (!next) setRenaming(undefined); }}>
        <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{t('looks.rename')}</DialogTitle></DialogHeader>
          {renaming && <RenameForm look={renaming} close={() => setRenaming(undefined)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RenameForm({ look, close }: { look: NamedLook; close: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const [name, setName] = useState(look.name ?? '');
  const [taken, setTaken] = useState(false);
  return (
    <form className="grid gap-3" onSubmit={(event) => {
      event.preventDefault();
      if (renameLook(look.id, name)) close();
      else setTaken(true);
    }}>
      <Input autoFocus autoComplete="off" value={name} maxLength={MAX_LOOK_NAME} aria-label={t('looks.name')} placeholder={t('looks.name')}
        aria-invalid={taken || undefined} aria-describedby={taken ? id : undefined} onChange={(event) => { setName(event.target.value); setTaken(false); }} />
      {taken && <p id={id} role="alert" className="text-destructive text-sm">{t('looks.taken')}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>{t('app.cancel')}</Button>
        <Button type="submit" disabled={!name.trim()}>{t('app.save')}</Button>
      </div>
    </form>
  );
}
