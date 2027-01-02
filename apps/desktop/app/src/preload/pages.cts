import { contextBridge, ipcRenderer } from 'electron';

// WebRTC follows neither the content policy nor the request filter, so it is
// gone before any script of the page runs. In a frame, nothing else happens.
contextBridge.executeInMainWorld({
  func: () => {
    for (const name of [
      'RTCPeerConnection',
      'webkitRTCPeerConnection',
      'WebTransport',
    ])
      Reflect.deleteProperty(globalThis, name);
  },
});

if (process.isMainFrame) {
  /** Hands each message to whoever listens now. */
  const listeners = <Run,>() => {
    const all = new Set<{ run: Run }>();
    const add = (run: Run) => {
      const one = { run };
      all.add(one);
      return () => {
        all.delete(one);
      };
    };
    /** One that throws never keeps the later ones from hearing it. */
    const tell = (hand: (run: Run) => void) => {
      for (const { run } of all) {
        try {
          hand(run);
        } catch {
          // No details: they may hold what the page is to forget.
          console.error('A part of this page did not take a message.');
        }
      }
    };
    return { all, add, tell };
  };
  const changes = listeners<() => void>();
  const clears = listeners<(reason?: 'account') => void>();
  const quiets = listeners<() => void>();
  const goes = listeners<(place: unknown) => void>();
  const saves = listeners<() => Promise<boolean>>();
  const sideEvents = listeners<(event: unknown) => void>();
  const sideAsks = listeners<() => void>();
  // Null: the sidebar needs the list. No copy of it is kept here.
  ipcRenderer.on('pages:side', (_event, event: unknown) => {
    if (event === null) sideAsks.tell((run) => run());
    else sideEvents.tell((run) => run(event));
  });
  ipcRenderer.on('pages:change', () => {
    changes.tell((run) => run());
  });
  ipcRenderer.on('pages:quiet', () => {
    quiets.tell((run) => run());
  });
  ipcRenderer.on('pages:clear', (_event, reason: unknown) => {
    clears.tell((run) => run(reason === 'account' ? 'account' : undefined));
  });
  ipcRenderer.on('pages:go', (_event, place: unknown) => {
    goes.tell((run) => run(place));
  });
  // Every part of the page saves, also when another one can't.
  ipcRenderer.on(
    'pages:save',
    async (_event, number: unknown, updating?: boolean) => {
      // Respect the page's existing leave guards without requesting a
      // navigation or displaying a dialog. A missing reply vetoes the quit.
      const busy = () =>
        contextBridge.executeInMainWorld({
          func: () =>
            window.dispatchEvent(
              new Event('tuturuuu:before-update', { cancelable: true })
            ) &&
            window.dispatchEvent(
              new Event('beforeunload', { cancelable: true })
            ),
        }) !== true || hasDraft();
      const hasDraft = () =>
        Array.from(
          document.querySelectorAll('textarea, input, [contenteditable="true"]')
        ).some((field) => {
          if (field instanceof HTMLInputElement)
            return (
              /^(text|search|email|url|tel|password|file)$/.test(field.type) &&
              !!field.value
            );
          return field instanceof HTMLTextAreaElement
            ? !!field.value
            : !!field.textContent;
        });
      if (updating && busy()) {
        ipcRenderer.send('pages:saved', number, false);
        return;
      }
      const saved = await Promise.all(
        [...saves.all].map(async ({ run }) => {
          try {
            return (await run()) === true;
          } catch {
            return false;
          }
        })
      );
      ipcRenderer.send(
        'pages:saved',
        number,
        saved.every(Boolean) && (!updating || !busy())
      );
    }
  );
  /** The page of this app is there: its text, its data and its fonts. */
  const isDrawn = (app: unknown) => {
    const shell = document.querySelector<HTMLElement>('[data-shell]');
    // Settings has no shell. The address may be ahead of what is there.
    const page = shell ?? document.querySelector('[role=dialog]');
    return (
      location.hash.split('/')[1] === app &&
      (!shell || shell.dataset.shell === app) &&
      document.fonts.status === 'loaded' &&
      !document.querySelector('[data-waiting]') &&
      Boolean(page?.textContent?.trim())
    );
  };
  /** The last one asked for. Nobody waits for those before it. */
  let drawing: unknown;
  ipcRenderer.on('pages:draw', (_event, number, app: unknown, limit) => {
    drawing = number;
    const end = performance.now() + Number(limit);
    let steady = 0;
    const look = () => {
      if (drawing !== number || performance.now() > end) return;
      // A font is only asked for once there is text, so one frame is no proof.
      steady = isDrawn(app) ? steady + 1 : 0;
      if (steady < 3) requestAnimationFrame(look);
      else ipcRenderer.send('pages:drawn', number);
    };
    look();
  });
  // The app sees the mouse and the keys itself, but not a press by VoiceOver or
  // Voice Control. A script can make such an event too, by `click()` on a label,
  // while the browser knows of a person. So it counts for a few calls only.
  addEventListener(
    'click',
    ({ isTrusted }) => {
      if (isTrusted && navigator.userActivation.isActive)
        ipcRenderer.send('pages:press');
    },
    true
  );
  // VoiceOver's press is also one that no script can make: a trusted `mousedown`
  // with no click count, and at once the click of the same control. So it can
  // start more. `reported.ts` says what.
  const CONTROL = [
    ...['button', 'a[href]', 'summary', 'label', 'input', 'select'],
    ...['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio']
      .concat(['option', 'tab', 'switch', 'checkbox', 'radio'])
      .map((role) => `[role="${role}"]`),
  ].join();
  const PRESS_MS = 100;
  let pressed: { on: EventTarget | undefined; at: number } | null = null;
  const isMeant = (event: Event) =>
    event.isTrusted && navigator.userActivation.isActive;
  const canPress = (on: EventTarget | undefined) => {
    const control = on instanceof Element ? on.closest(CONTROL) : null;
    return (
      control?.isConnected === true &&
      control.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }) &&
      !control.matches(':disabled') &&
      !control.closest('[aria-disabled="true"], [inert]')
    );
  };
  addEventListener(
    'mousedown',
    (event) => {
      pressed =
        isMeant(event) && event.detail === 0
          ? { on: event.composedPath()[0], at: event.timeStamp }
          : null;
    },
    true
  );
  addEventListener(
    'click',
    (event) => {
      const last = pressed;
      pressed = null;
      const on = event.composedPath()[0];
      if (
        last?.on !== undefined &&
        last.on === on &&
        isMeant(event) &&
        event.timeStamp - last.at <= PRESS_MS &&
        canPress(on)
      )
        ipcRenderer.send('pages:pressed');
    },
    true
  );
  contextBridge.exposeInMainWorld('tuturuuu', {
    call: (name: unknown, value: unknown) =>
      ipcRenderer.invoke('pages:own', name, value),
    onChange: changes.add,
    onClear: clears.add,
    onSave: saves.add,
    onGo: goes.add,
    microphone: {
      onEnd: quiets.add,
      closed: () => ipcRenderer.send('pages:quiet'),
    },
    side: {
      show: (list: unknown) => ipcRenderer.send('pages:side', 'show', list),
      focus: (where: unknown) => ipcRenderer.send('pages:side', 'focus', where),
      onEvent: sideEvents.add,
      onAsk: sideAsks.add,
    },
  });
  // The engine is on this computer. A lost connection means nothing to it.
  addEventListener(
    'offline',
    (event) => event.stopImmediatePropagation(),
    true
  );
  // All that a page has: a name with values, and the end of its own call.
  contextBridge.exposeInMainWorld('lumenEngine', {
    call: (number: unknown, name: unknown, values: unknown) =>
      ipcRenderer.invoke('pages:call', number, name, values),
    stop: (number: unknown) => ipcRenderer.send('pages:stop', number),
  });
}
