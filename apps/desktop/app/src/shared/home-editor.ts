import {
  defaults,
  move,
  type Card,
  type Layout,
  type LayoutSnapshot,
} from './home-layout.ts';

type Options = {
  language: string;
  labels: Partial<Record<Card, string>>;
  toolbar: HTMLElement;
  grid: HTMLElement;
  save(layout: Layout, revision: string): Promise<LayoutSnapshot | null>;
  beforeChange?(layout: Layout): string | null;
  read(): Promise<LayoutSnapshot | null>;
  show(layout: Layout, revision: string): void;
};
const previews: Record<Card, [string, string]> = {
  calendar: ['Today’s events', 'Sự kiện hôm nay'],
  tasks: ['Open tasks', 'Việc chưa xong'],
  recent: ['Recent conversations', 'Cuộc trò chuyện gần đây'],
  habits: ['Goals reached today', 'Mục tiêu đã đạt hôm nay'],
  focus: ['Timer and minutes', 'Hẹn giờ và số phút'],
  water: ['Water intake', 'Lượng nước đã uống'],
  garden: ['Plants and XP', 'Cây và XP'],
};

function button(text: string, run: () => void, label = text) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'home-action';
  element.textContent = text;
  element.ariaLabel = label;
  element.title = label;
  element.onclick = run;
  return element;
}

/** Owns only the toolbars. The two renderers keep their real widget bodies. */
export function editor(
  options: Options,
  initial: LayoutSnapshot & { layout: Layout }
) {
  const { toolbar, grid, labels } = options;
  const available = Object.keys(labels) as Card[];
  const vi = options.language === 'vi';
  const choose = (en: string, vn: string) => (vi ? vn : en);
  const history: Layout[] = [];
  let { layout, revision } = initial;
  let editing = false;
  let adding = false;
  let pending: Promise<boolean> | undefined;
  let rewardsOff = false;
  const allowed = (id: Card) => id !== 'garden' || !rewardsOff;
  function preserveUnavailable(next: Layout) {
    const result = [...next];
    layout.forEach((item, index) => {
      if (!allowed(item.id)) result.splice(index, 0, item);
    });
    return result;
  }
  let closed = false;
  let uncertain = false;
  let focus: Card | undefined;
  const actions = document.createElement('div');
  const live = document.createElement('div');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-atomic', 'true');
  actions.className = 'home-actions';
  toolbar.replaceChildren(actions, live);
  const narrow = () => grid.clientWidth < 720;
  function announce(text: string) {
    live.textContent = text;
  }

  function change(next: Layout, message: string, id?: Card, undo = false) {
    if (closed || pending || uncertain || next === layout) return;
    const reason = options.beforeChange?.(next);
    if (reason) {
      announce(reason);
      return;
    }
    pending = persist(next, message, id, undo).finally(() => {
      pending = undefined;
    });
  }

  async function persist(
    next: Layout,
    message: string,
    id: Card | undefined,
    undo: boolean
  ) {
    announce(choose('Saving…', 'Đang lưu…'));
    let recovered = false;
    let saved = await options.save(next, revision).catch(() => null);
    if (closed) return false;
    if (!saved?.layout) {
      // An atomic replacement may already have succeeded. Never repeat the write.
      saved = await options.read().catch(() => null);
      if (closed) return false;
      if (!saved?.layout) {
        uncertain = true;
        draw();
        announce(
          choose(
            'Could not verify the save. Reload the layout.',
            'Chưa thể xác nhận đã lưu. Hãy tải lại bố cục.'
          )
        );
        return false;
      }
      recovered = true;
      if (
        saved.revision === revision ||
        JSON.stringify(saved.layout) !== JSON.stringify(next)
      ) {
        if (saved.revision !== revision) {
          layout = saved.layout;
          revision = saved.revision;
          history.length = 0;
          options.show(layout, revision);
          draw();
        }
        announce(
          choose('Could not save. Try again.', 'Không lưu được. Hãy thử lại.')
        );
        return false;
      }
    }
    if (undo) history.pop();
    else {
      if (history.length >= 50) history.shift();
      history.push(layout);
    }
    layout = saved.layout;
    revision = saved.revision;
    adding = false;
    focus = id;
    options.show(layout, revision);
    draw();
    announce(
      recovered
        ? choose(
            'The layout was read back after a save error. Check it after restart.',
            'Đã đọc lại bố cục sau lỗi lưu. Hãy kiểm tra khi mở lại ứng dụng.'
          )
        : message
    );
    if (!id) actions.querySelector<HTMLButtonElement>('.home-toggle')?.focus();
    return true;
  }

  async function reload() {
    const latest = await options.read().catch(() => null);
    if (closed) return false;
    if (!latest?.layout) {
      announce(
        choose(
          'Could not read the layout. Try again.',
          'Không đọc được bố cục. Hãy thử lại.'
        )
      );
      return false;
    }
    layout = latest.layout;
    revision = latest.revision;
    history.length = 0;
    uncertain = false;
    options.show(layout, revision);
    draw();
    actions.querySelector<HTMLButtonElement>('.home-toggle')?.focus();
    announce(choose('Layout reloaded.', 'Đã tải lại bố cục.'));
    return true;
  }

  function draw() {
    if (uncertain) {
      editing = adding = false;
      grid.removeAttribute('data-editing');
      attach();
      const retry = button(choose('Reload layout', 'Tải lại bố cục'), () => {
        if (!pending && !closed)
          pending = reload().finally(() => {
            pending = undefined;
          });
      });
      actions.replaceChildren(retry);
      retry.focus();
      return;
    }
    grid.toggleAttribute('data-editing', editing);
    const toggle = button(
      editing ? choose('Done', 'Xong') : choose('Edit Home', 'Sửa Trang chủ'),
      () => {
        if (pending) return;
        editing = !editing;
        adding = false;
        draw();
        actions.querySelector<HTMLButtonElement>('.home-toggle')?.focus();
        announce(
          editing
            ? choose(
                'Use arrow keys to move a widget.',
                'Dùng phím mũi tên để di chuyển tiện ích.'
              )
            : choose('Editing finished.', 'Đã sửa xong.')
        );
      }
    );
    toggle.classList.add('home-toggle');
    actions.replaceChildren(toggle);
    if (editing) {
      const hidden = available.filter(
        (id) => allowed(id) && !layout.some((item) => item.id === id)
      );
      const add = button(choose('Add widgets', 'Thêm tiện ích'), () => {
        adding = !adding;
        draw();
        actions.querySelector('button')?.focus();
      });
      add.disabled = !hidden.length;
      add.setAttribute('aria-expanded', String(adding));
      const undo = button(choose('Undo', 'Hoàn tác'), () => {
        const previous = history.at(-1);
        if (previous)
          void change(
            previous,
            choose('Layout restored.', 'Đã khôi phục bố cục.'),
            undefined,
            true
          );
      });
      undo.disabled = !history.length;
      actions.prepend(
        add,
        undo,
        button(
          choose('Reset to default', 'Đặt lại mặc định'),
          () =>
            void change(
              preserveUnavailable(defaults(available)),
              choose(
                'Defaults restored. You can undo this.',
                'Đã đặt lại mặc định. Bạn có thể hoàn tác.'
              )
            )
        )
      );
      if (adding)
        for (const id of hidden) {
          const name = labels[id]!;
          const addOne = button(
            '+ ' + name + ' · ' + previews[id][vi ? 1 : 0],
            () =>
              void change(
                [...layout, { id, wide: false }],
                choose(name + ' added', 'Đã thêm ' + name),
                id
              )
          );
          actions.append(addOne);
        }
    }
    attach();
  }

  function attach() {
    if (closed) return;
    const visible = layout.filter((item) => allowed(item.id));
    for (const tile of grid.querySelectorAll<HTMLElement>('[data-widget]')) {
      const id = tile.dataset.widget as Card;
      const index = visible.findIndex((item) => item.id === id);
      const item = visible[index];
      const inline = tile.querySelector<HTMLElement>(
        '[data-widget-title] [data-tools]'
      );
      const fallback = tile.querySelector<HTMLElement>(':scope > [data-tools]');
      if (inline && fallback) fallback.replaceChildren();
      const controls = inline ?? fallback;
      const name = labels[id];
      if (!controls || !item || !name) continue;
      controls.replaceChildren();
      tile.onkeydown = null;
      if (!editing) {
        tile.removeAttribute('tabindex');
        tile.removeAttribute('aria-label');
        continue;
      }
      tile.setAttribute('aria-label', name);
      const relocate = (to: number) => {
        const next = move(visible, index, to - index);
        if (next === visible) return;
        void change(
          preserveUnavailable(next),
          name +
            choose(', position ', ', vị trí ') +
            (to + 1) +
            '/' +
            visible.length,
          id
        );
      };
      const hide = () =>
        void change(
          layout.filter((v) => v.id !== id),
          choose(name + ' hidden', 'Đã ẩn ' + name),
          (visible[index + 1] ?? visible[index - 1])?.id
        );
      const size = item.wide
        ? choose('Half width', 'Nửa chiều rộng')
        : choose('Full width', 'Toàn chiều rộng');
      const resize = () => {
        if (!narrow())
          void change(
            layout.map((v) => (v.id === id ? { id, wide: !v.wide } : v)),
            name + ' · ' + size,
            id
          );
      };
      tile.tabIndex = 0;
      tile.onkeydown = (e) => {
        if (
          e.target !== tile ||
          e.repeat ||
          e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          !['ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown'].includes(e.key)
        )
          return;
        e.preventDefault();
        relocate(index + (['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1));
      };
      const up = button(choose('Move up', 'Di chuyển lên'), () =>
        relocate(index - 1)
      );
      const down = button(choose('Move down', 'Di chuyển xuống'), () =>
        relocate(index + 1)
      );
      up.disabled = index === 0;
      down.disabled = index === visible.length - 1;
      const panel = document.createElement('div');
      panel.className = 'home-options';
      panel.hidden = true;
      const menu = button(
        '•••',
        () => {
          panel.hidden = !panel.hidden;
          menu.setAttribute('aria-expanded', String(!panel.hidden));
        },
        choose('Options for ', 'Tùy chọn cho ') + name
      );
      menu.setAttribute('aria-expanded', 'false');
      controls.onkeydown = (e) => {
        if (e.key === 'Escape') {
          panel.hidden = true;
          menu.setAttribute('aria-expanded', 'false');
          menu.focus();
        }
      };
      const width = button(size, resize);
      width.dataset.resize = '';
      panel.append(up, down, width, button(choose('Hide', 'Ẩn'), hide));
      const handle = button(
        inline ? '⠿' : '⠿ ' + name,
        () => tile.focus(),
        choose('Move ', 'Di chuyển ') + name
      );
      handle.classList.add('home-grip');
      const corner = button('◢', resize, size + ' · ' + name);
      corner.dataset.resize = '';
      corner.classList.add('home-corner');
      const drag = (el: HTMLElement, sizing: boolean) => {
        el.onpointerdown = (e) => {
          if (e.button !== 0 || pending || !e.isPrimary) return;
          el.setPointerCapture(e.pointerId);
          let to = index;
          const clear = () => {
            grid
              .querySelectorAll('[data-target]')
              .forEach((v) => v.removeAttribute('data-target'));
            el.onpointermove = el.onpointerup = el.onpointercancel = null;
          };
          el.onpointercancel = clear;
          el.onlostpointercapture = clear;
          el.onpointermove = (point) => {
            if (sizing) return;
            const target = document
              .elementFromPoint(point.clientX, point.clientY)
              ?.closest<HTMLElement>('[data-widget]');
            if (!target || !grid.contains(target)) return;
            grid
              .querySelectorAll('[data-target]')
              .forEach((v) => v.removeAttribute('data-target'));
            target.dataset.target = '';
            to = visible.findIndex((v) => v.id === target.dataset.widget);
          };
          el.onpointerup = (point) => {
            clear();
            const delta = point.clientX - e.clientX;
            if (!sizing) relocate(to);
            else if (Math.abs(delta) > 12) {
              el.onclick = () => {};
              setTimeout(() => {
                el.onclick = resize;
              }, 0);
              if (item.wide ? delta < 0 : delta > 0) resize();
            }
          };
        };
      };
      drag(handle, false);
      drag(corner, true);
      controls.append(
        handle,
        menu,
        panel,
        button('×', hide, choose('Hide ', 'Ẩn ') + name),
        corner
      );
      // React moves existing tiles after show returns. Focus only in the final order.
      if (focus === id && grid.children[index] === tile) {
        tile.focus();
        focus = undefined;
      }
    }
  }
  draw();
  return {
    attach,
    rewards(off: boolean) {
      if (off === rewardsOff) return;
      rewardsOff = off;
      draw();
    },
    close() {
      closed = true;
    },
    saving: () => !!pending,
    settled: () => pending ?? Promise.resolve(true),
  };
}
