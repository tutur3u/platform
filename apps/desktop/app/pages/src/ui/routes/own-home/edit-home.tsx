import {
  ArrowDown,
  ArrowUp,
  EyeOff,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  type Card,
  defaults,
  type Layout,
  type LayoutSnapshot,
  move,
} from '../../../../../src/shared/home-layout';

export type LayoutSaving = {
  settled(): Promise<boolean>;
  saving(): boolean;
};

const same = (a: Layout, b: Layout) =>
  a.length === b.length &&
  a.every((item, i) => item.id === b[i]?.id && item.wide === b[i]?.wide);

/** The button that edits Home, and the dialog in which widgets are chosen and ordered. */
export function EditHome({
  language,
  layout,
  revision,
  labels,
  rewardsOff,
  ref,
  beforeChange,
  save,
  read,
  show,
}: {
  language: string;
  layout: Layout;
  revision: string;
  labels: Record<Card, string>;
  rewardsOff: boolean;
  ref?: Ref<LayoutSaving>;
  /** A reason against this change, or null. */
  beforeChange(next: Layout): string | null;
  save(next: Layout, revision: string): Promise<LayoutSnapshot | null>;
  read(): Promise<LayoutSnapshot | null>;
  show(next: Layout, revision: string): void;
}) {
  const say = (en: string, vn: string) => (language === 'vi' ? vn : en);
  const [isOpen, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [isSaving, setSaving] = useState(false);
  /** The save could not be read back. Nothing is written again before a reload. */
  const [isUnsure, setUnsure] = useState(false);
  const history = useRef<Layout[]>([]);
  const pending = useRef<Promise<boolean> | null>(null);
  const changed = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes on after the next change, if its button moved or went. */
  const onward = useRef<string | null>(null);
  useEffect(() => {
    if (isSaving || !onward.current) return;
    const name = onward.current;
    onward.current = null;
    content.current
      ?.querySelector<HTMLElement>(`[data-edit="${name}"]`)
      ?.focus();
  }, [isSaving]);
  useImperativeHandle(ref, () => ({
    settled: () => pending.current ?? Promise.resolve(true),
    saving: () => !!pending.current,
  }));

  const allowed = (id: Card) => id !== 'garden' || !rewardsOff;
  const visible = layout.filter(({ id }) => allowed(id));
  const hidden = (Object.keys(labels) as Card[]).filter(
    (id) => allowed(id) && !layout.some((item) => item.id === id)
  );
  /** Cards that cannot be shown now keep their places. */
  const keep = (next: Layout) => {
    const result = [...next];
    layout.forEach((item, index) => {
      if (!allowed(item.id)) result.splice(index, 0, item);
    });
    return result;
  };

  async function persist(next: Layout, isUndo: boolean, done: string) {
    // Only what the last change came to is told after closing.
    changed.current = false;
    setNote(say('Saving…', 'Đang lưu…'));
    let saved = await save(next, revision).catch(() => null);
    let isRecovered = false;
    if (!saved?.layout) {
      // The write may have happened. Read it back, and never repeat it.
      saved = await read().catch(() => null);
      if (!saved?.layout) {
        setUnsure(true);
        setNote(
          say(
            'Could not verify the save. Reload the layout.',
            'Chưa thể xác nhận đã lưu. Hãy tải lại bố cục.'
          )
        );
        return false;
      }
      if (saved.revision === revision || !same(saved.layout, next)) {
        if (saved.revision !== revision) {
          history.current = [];
          show(saved.layout, saved.revision);
        }
        setNote(
          say('Could not save. Try again.', 'Không lưu được. Hãy thử lại.')
        );
        return false;
      }
      isRecovered = true;
    }
    if (isUndo) history.current.pop();
    else history.current = [...history.current.slice(-49), layout];
    changed.current = !isRecovered;
    show(saved.layout, saved.revision);
    setNote(
      isRecovered
        ? say(
            'The layout was read back after a save error. Check it after restart.',
            'Đã đọc lại bố cục sau lỗi lưu. Hãy kiểm tra khi mở lại ứng dụng.'
          )
        : done
    );
    return true;
  }

  function track(work: Promise<boolean>) {
    setSaving(true);
    pending.current = work.finally(() => {
      pending.current = null;
      setSaving(false);
    });
  }

  function change(
    next: Layout,
    { isUndo = false, done = '', focus = '' } = {}
  ) {
    if (pending.current || isUnsure || same(next, layout)) return;
    const reason = beforeChange(next);
    if (reason) return setNote(reason);
    onward.current = focus || null;
    track(persist(next, isUndo, done));
  }

  async function reload() {
    const latest = await read().catch(() => null);
    if (!latest?.layout) {
      setNote(
        say(
          'Could not read the layout. Try again.',
          'Không đọc được bố cục. Hãy thử lại.'
        )
      );
      return false;
    }
    history.current = [];
    setUnsure(false);
    show(latest.layout, latest.revision);
    setNote(say('Layout reloaded.', 'Đã tải lại bố cục.'));
    return true;
  }

  const relocate = (from: number, by: number) => {
    const moved = move(visible, from, by);
    const id = visible[from]?.id;
    if (moved === visible || !id) return;
    const [place, all] = [from + by + 1, visible.length];
    // At an end, the button that was pressed can do no more.
    const way = by < 0 ? (place === 1 ? 'down' : 'up') : place === all ? 'up' : 'down';
    change(keep(moved), {
      done: say(
        `${labels[id]}: ${place} of ${all}`,
        `${labels[id]}: vị trí ${place} trên ${all}`
      ),
      focus: `${way}-${id}`,
    });
  };
  const title = say('Edit Home', 'Sửa Trang chủ');

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        // A save that fails has to be seen here.
        if (!open && pending.current) return;
        setOpen(open);
        if (open) {
          changed.current = false;
          if (!isUnsure) setNote('');
        } else if (changed.current) {
          toast.success(
            say('Home layout saved', 'Đã lưu bố cục Trang chủ')
          );
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="order-1 size-8"
          aria-label={title}
          title={title}
        >
          <Pencil aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent ref={content} className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {say(
              'Choose what Home shows, and in which order.',
              'Chọn nội dung trên Trang chủ và thứ tự của chúng.'
            )}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y">
          {visible.map(({ id, wide }, index) => {
            const name = labels[id];
            const width = wide
              ? say('Half width', 'Nửa chiều rộng')
              : say('Full width', 'Toàn chiều rộng');
            const actions = [
              {
                key: 'up',
                label: say('Move up', 'Di chuyển lên'),
                icon: ArrowUp,
                off: index === 0,
                run: () => relocate(index, -1),
              },
              {
                key: 'down',
                label: say('Move down', 'Di chuyển xuống'),
                icon: ArrowDown,
                off: index === visible.length - 1,
                run: () => relocate(index, 1),
              },
              {
                key: 'width',
                label: width,
                icon: wide ? Minimize2 : Maximize2,
                off: false,
                run: () =>
                  change(
                    layout.map((item) =>
                      item.id === id ? { id, wide: !wide } : item
                    )
                  ),
              },
              {
                key: 'hide',
                label: say('Hide', 'Ẩn'),
                icon: EyeOff,
                off: false,
                run: () =>
                  change(
                    layout.filter((item) => item.id !== id),
                    { focus: `add-${id}` }
                  ),
              },
            ];
            return (
              <li key={id} className="flex items-center gap-1 py-1">
                <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                {actions.map(({ key, label, icon: Icon, off, run }) => (
                  <Button
                    key={key}
                    data-edit={`${key}-${id}`}
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`${label}: ${name}`}
                    title={label}
                    disabled={off || isUnsure}
                    aria-disabled={isSaving}
                    onClick={run}
                  >
                    <Icon aria-hidden="true" />
                  </Button>
                ))}
              </li>
            );
          })}
        </ul>
        {hidden.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-semibold text-sm">
              {say('Add widgets', 'Thêm tiện ích')}
            </h3>
            <div className="flex flex-wrap gap-2">
              {hidden.map((id) => (
                <Button
                  key={id}
                  data-edit={`add-${id}`}
                  variant="outline"
                  size="sm"
                  disabled={isUnsure}
                  aria-disabled={isSaving}
                  onClick={() =>
                    change([...layout, { id, wide: false }], {
                      focus: `hide-${id}`,
                    })
                  }
                >
                  <Plus aria-hidden="true" />
                  {labels[id]}
                </Button>
              ))}
            </div>
          </div>
        )}
        <p role="status" className="text-muted-foreground text-sm empty:hidden">
          {note}
        </p>
        <DialogFooter className="gap-2">
          {isUnsure ? (
            <Button
              variant="outline"
              onClick={() => {
                if (!pending.current) track(reload());
              }}
            >
              {say('Reload layout', 'Tải lại bố cục')}
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                disabled={history.current.length === 0}
                aria-disabled={isSaving}
                onClick={() => {
                  const previous = history.current.at(-1);
                  if (previous) change(previous, { isUndo: true });
                }}
              >
                {say('Undo', 'Hoàn tác')}
              </Button>
              <Button
                variant="ghost"
                aria-disabled={isSaving}
                onClick={() =>
                  change(keep(defaults(Object.keys(labels) as Card[])))
                }
              >
                {say('Reset to default', 'Đặt lại mặc định')}
              </Button>
            </>
          )}
          <DialogClose asChild>
            <Button>{say('Done', 'Xong')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
