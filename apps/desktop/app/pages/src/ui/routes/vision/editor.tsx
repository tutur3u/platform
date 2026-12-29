import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import {
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  type Board,
  type Item,
  MOST,
  photosOf,
  SPACE,
} from '../../../../../src/shared/vision/board';
import { useI18n } from '../../i18n';
import { type EditorProps, useWhy } from '../../office/item-page';
import { BoardItem } from './board-item';
import { addPhoto, convertPhoto } from './calls';
import { Details } from './details';
import {
  added,
  changed,
  firstStep,
  layered,
  type NewItem,
  onBoard,
  placeFor,
  pulled,
  redone,
  stepped,
  type Steps,
  undone,
  without,
} from './edit';
import { drawPhoto, PhotoRefused } from './photo-file';
import { ToolRow } from './tool-row';
import { usePhotos } from './use-photos';
import { useScale } from './use-scale';

const STEP = 10;
const FAR = 50;
const LONGEST_SIDE = 420;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const isField = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (/^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName) ||
    target.isContentEditable);

/** The open board. The page around it saves each change. */
export function BoardEditor({ initial, onDraft, onWork }: EditorProps<Board>) {
  const { t } = useI18n();
  const reason = useWhy();
  const help = useId();
  const [steps, setSteps] = useState(() => firstStep(initial));
  const now = useRef(steps);
  const [chosen, setChosen] = useState<string>();
  const [isOpen, setIsOpen] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const adding = useRef(false);
  const [said, setSaid] = useState('');
  const frame = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const isHere = useRef(true);
  const { scale, closer, further, whole } = useScale(frame);
  const board = steps.now;
  const { items } = board;
  const { photos, isFailed, again } = usePhotos(photosOf(board));
  const item = items.find(({ id }) => id === chosen);

  const put = (next: Steps) => {
    if (next === now.current) return false;
    now.current = next;
    setSteps(next);
    onDraft(next.now);
    return true;
  };
  const edit = (next: Board, of?: string) =>
    put(stepped(now.current, next, of));
  const undo = () => {
    if (put(undone(now.current))) setSaid(t('vision.said.undone'));
  };
  const redo = () => {
    if (put(redone(now.current))) setSaid(t('vision.said.redone'));
  };

  const focusOn = (id: string | undefined) =>
    requestAnimationFrame(() => {
      const one =
        id && page.current?.querySelector(`[data-vision-item="${id}"]`);
      (one ? (one as HTMLElement) : frame.current)?.focus();
    });
  const openDetails = () => {
    setIsOpen(true);
    requestAnimationFrame(() =>
      page.current
        ?.querySelector<HTMLElement>(
          '[data-vision-details] :is(input, textarea)'
        )
        ?.focus()
    );
  };

  /** Where one looks now, in the measure of the board. */
  const middle = () => {
    const box = frame.current;
    if (!box?.clientWidth) return undefined;
    return {
      x: (box.scrollLeft + box.clientWidth / 2) / scale,
      y: (box.scrollTop + box.clientHeight / 2) / scale,
    };
  };
  const hasRoom = () => {
    if (now.current.now.items.length < MOST.items) return true;
    toast.error(t('vision.no.items', { count: MOST.items }));
    return false;
  };
  const hasRoomForPhoto = () => {
    if (!hasRoom()) return false;
    if (photosOf(now.current.now).length < MOST.photos) return true;
    toast.error(t('vision.no.photos', { count: MOST.photos }));
    return false;
  };
  const add = (one: NewItem) => {
    if (!edit(added(now.current.now, [one]))) return;
    setChosen(one.id);
    setSaid(t('vision.said.added'));
  };
  const addText = () => {
    if (!hasRoom()) return;
    add({
      kind: 'text',
      id: crypto.randomUUID(),
      ...placeFor(items, { w: 420, h: 130 }, middle()),
      text: '',
      size: 'l',
      colour: 'plain',
    });
    openDetails();
  };
  const addGoal = () => {
    if (!hasRoom()) return;
    add({
      kind: 'goal',
      id: crypto.randomUUID(),
      ...placeFor(items, { w: 420, h: 230 }, middle()),
      title: '',
      note: '',
      due: null,
      progress: 0,
      colour: 'mint',
      links: [],
    });
    openDetails();
  };

  const addFiles = (files: File[], at?: { x: number; y: number }) => {
    if (adding.current) return;
    adding.current = true;
    const work = bringIn(files, at).finally(() => {
      adding.current = false;
      setIsAdding(false);
    });
    onWork?.(work);
  };
  async function bringIn(files: File[], at?: { x: number; y: number }) {
    setIsAdding(true);
    setSaid(t('vision.adding'));
    for (const file of files) {
      const name = file.name.slice(0, 80) || t('vision.unnamed');
      if (!hasRoomForPhoto()) break;
      try {
        const { id, width, height } = await addPhoto(
          await drawPhoto(file, convertPhoto)
        );
        // The board was closed all the same. The photo goes by itself later.
        if (!isHere.current) return;
        // Something else may have been added meanwhile.
        if (!hasRoomForPhoto()) break;
        const by = LONGEST_SIDE / Math.max(width, height);
        add({
          kind: 'photo',
          id: crypto.randomUUID(),
          ...placeFor(
            now.current.now.items,
            { w: width * by, h: height * by },
            at ?? middle()
          ),
          photo: id,
          alt: '',
          fit: 'cover',
        });
      } catch (error) {
        if (!isHere.current) return;
        toast.error(
          error instanceof PhotoRefused
            ? t(`vision.no.${error.why}`, { name })
            : reason(error)
        );
        // What the store refuses now, it also refuses for the next one.
        if (!(error instanceof PhotoRefused)) break;
      }
    }
  }

  const remove = (id: string) => {
    const index = now.current.now.items.findIndex((one) => one.id === id);
    if (!edit(without(now.current.now, id))) return;
    const left = now.current.now.items;
    const next = left[Math.min(index, left.length - 1)]?.id;
    setChosen(next);
    if (!next) setIsOpen(false);
    setSaid(t('vision.said.removed'));
    focusOn(next);
  };
  const layer = (id: string, by: 1 | -1) => {
    edit(layered(now.current.now, id, by));
    const { items: all } = now.current.now;
    const index = all.findIndex((one) => one.id === id) + 1;
    setSaid(t('vision.said.layer', { index, count: all.length }));
  };
  const box = (
    id: string,
    next: Pick<Item, 'x' | 'y' | 'w' | 'h'>,
    how: 'moved' | 'sized',
    of?: string
  ) => {
    edit(changed(now.current.now, id, next), of);
    const { x, y, w, h } = next;
    setSaid(t(`vision.said.${how}`, how === 'moved' ? { x, y } : { w, h }));
  };

  const press = (one: Item) => (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey) return;
    const { key } = event;
    const way = ARROWS[key];
    if (way) {
      event.preventDefault();
      const by = event.shiftKey ? FAR : STEP;
      const [dx, dy] = [way[0] * by, way[1] * by];
      const { x, y, w, h } = one;
      if (event.altKey)
        return box(one.id, pulled(one, dx, dy), 'sized', `size ${one.id}`);
      const next = onBoard({ x: x + dx, y: y + dy, w, h });
      return box(one.id, next, 'moved', `move ${one.id}`);
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      openDetails();
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      remove(one.id);
    } else if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
      event.preventDefault();
      layer(one.id, event.code === 'BracketRight' ? 1 : -1);
    } else if (key === 'Escape' && chosen) {
      event.preventDefault();
      setIsOpen(false);
      setChosen(undefined);
      frame.current?.focus();
    }
  };

  // These reach the board wherever the keyboard is, but not a field.
  const latest = useRef({ undo, redo, addFiles });
  latest.current = { undo, redo, addFiles };
  useEffect(() => {
    isHere.current = true;
    const down = (event: globalThis.KeyboardEvent) => {
      if (!event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'z' || isField(event.target)) return;
      event.preventDefault();
      latest.current[event.shiftKey ? 'redo' : 'undo']();
    };
    const paste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (!files.length || isField(event.target)) return;
      event.preventDefault();
      latest.current.addFiles(files);
    };
    document.addEventListener('keydown', down);
    document.addEventListener('paste', paste);
    return () => {
      isHere.current = false;
      document.removeEventListener('keydown', down);
      document.removeEventListener('paste', paste);
    };
  }, []);

  const hasFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes('Files');
  const drop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    setIsOver(false);
    const surface = page.current
      ?.querySelector('[data-vision-surface]')
      ?.getBoundingClientRect();
    const at = surface && {
      x: (event.clientX - surface.left) / scale,
      y: (event.clientY - surface.top) / scale,
    };
    addFiles([...event.dataTransfer.files], at);
  };

  return (
    <div
      ref={page}
      className="flex h-full min-h-0 flex-col"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setIsOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setIsOver(false);
      }}
      onDrop={drop}
    >
      <ToolRow
        isAdding={isAdding}
        onFiles={(files) => addFiles(files)}
        onText={addText}
        onGoal={addGoal}
        onUndo={steps.past.length ? undo : undefined}
        onRedo={steps.future.length ? redo : undefined}
        onDetails={item && openDetails}
        onCloser={closer}
        onFurther={further}
        onWhole={whole}
      />
      <p role="status" className="sr-only">
        {said}
      </p>
      <p id={help} className="sr-only">
        {t('vision.keys')}
      </p>
      {isFailed && (
        <div
          role="alert"
          className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm"
        >
          <p className="mr-auto">{t('vision.notLoaded')}</p>
          <Button size="sm" variant="outline" onClick={again}>
            {t('app.retry')}
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          ref={frame}
          tabIndex={-1}
          className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-muted/40 p-4"
          onPointerDown={({ target }) => {
            if ((target as HTMLElement).closest('[data-vision-item]')) return;
            setChosen(undefined);
            setIsOpen(false);
          }}
        >
          <div
            className={`relative mx-auto overflow-hidden rounded-2xl border bg-background ${isOver ? 'border-primary' : ''}`}
            data-vision-surface=""
            style={{ width: SPACE.width * scale, height: SPACE.height * scale }}
          >
            <ul
              aria-label={t('vision.board')}
              className="absolute top-0 left-0"
              style={{
                width: SPACE.width,
                height: SPACE.height,
                transform: `scale(${scale})`,
                transformOrigin: '0 0',
              }}
            >
              {items.map((one, index) => (
                <BoardItem
                  key={one.id}
                  item={one}
                  place={t('vision.place', {
                    index: index + 1,
                    count: items.length,
                  })}
                  help={help}
                  data={
                    one.kind === 'photo' ? photos.get(one.photo) : undefined
                  }
                  scale={scale}
                  isChosen={one.id === chosen}
                  onChoose={() => setChosen(one.id)}
                  onOpen={openDetails}
                  onBox={(next, how) => box(one.id, next, how)}
                  onKey={press(one)}
                />
              ))}
            </ul>
            {(isOver || !items.length) && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 p-6 text-center">
                <p className="rounded-lg bg-background px-3 py-1 font-semibold">
                  {t(isOver ? 'vision.drop' : 'vision.empty')}
                </p>
                {!isOver && (
                  <p className="text-muted-foreground text-sm">
                    {t('vision.emptyHint')}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        {isOpen && item && (
          <Details
            key={item.id}
            item={item}
            onChange={(part, of) =>
              edit(
                changed(now.current.now, item.id, part),
                `${of} ${item.id}`
              )
            }
            onLayer={(by) => layer(item.id, by)}
            onRemove={() => remove(item.id)}
            onClose={() => {
              setIsOpen(false);
              focusOn(item.id);
            }}
          />
        )}
      </div>
    </div>
  );
}
