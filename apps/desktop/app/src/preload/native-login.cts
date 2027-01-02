import { ipcRenderer } from 'electron';

// The sign-in form. The page itself has no script. Each thing is sent once, for
// one real press, and what was typed leaves the field at the same moment.
type Step = {
  step?: unknown;
  seconds?: unknown;
  number?: unknown;
  email?: unknown;
};
type View = 'primary' | 'factor' | 'waiting' | 'account';

type Look = { tokens: Record<string, string>; isDark: boolean };

ipcRenderer.on('native-login:look', (_event, { tokens, isDark }: Look) => {
  const { classList, style } = document.documentElement;
  for (const [name, value] of Object.entries(tokens))
    style.setProperty(name, value);
  classList.toggle('dark', isDark);
});

addEventListener('DOMContentLoaded', () => {
  const element = (id: string) => document.getElementById(id) as HTMLElement;
  const input = (id: string) => element(id) as HTMLInputElement;
  const status = element('status');
  const cancel = () => ipcRenderer.send('native-login:cancel');
  element('cancel').addEventListener('click', (event) => {
    if (event.isTrusted) cancel();
  });
  addEventListener('keydown', (event) => {
    if (event.isTrusted && event.key === 'Escape') cancel();
  });

  /** Where the card is, so that the check for people stays inside it. */
  const card = document.querySelector('main') as HTMLElement;
  const place = () => {
    const { x, y, width, height } = card.getBoundingClientRect();
    const { fontSize } = getComputedStyle(document.documentElement);
    const rem = Number.parseFloat(fontSize);
    const title = card.querySelector(
      ':is(form, #waiting, #account):not([hidden]) h1'
    ) as HTMLElement;
    const top = title.getBoundingClientRect().bottom + rem / 2;
    ipcRenderer.send('native-login:card', { x, y, width, height, top, rem });
  };
  new ResizeObserver(place).observe(card);
  addEventListener('resize', place);
  addEventListener('scroll', place, { passive: true });

  let busy = false;
  const isSecond = () => !element('factor').hidden;
  /** The sign beside the words is there for a problem only. */
  const write = (words: string, isProblem = false) => {
    element('problem').hidden = !isProblem;
    status.textContent = words;
  };
  const markBad = (isBad: boolean) => {
    for (const id of ['email', 'secret', 'proof'])
      input(id).ariaInvalid = isBad ? 'true' : null;
  };
  let offered: readonly string[] = [];
  const show = (view: View) => {
    for (const one of ['primary', 'factor', 'waiting', 'account'])
      element(one).hidden = one !== view;
    // The buttons of the browser stand for it while there are any.
    element('website').hidden = view !== 'primary' || offered.length > 0;
    element('change').hidden = view !== 'factor';
    element('ways').hidden = view !== 'primary' || offered.length === 0;
  };
  ipcRenderer.on('native-login:ways', (_event, ways: readonly string[]) => {
    offered = ways;
    for (const way of document.querySelectorAll<HTMLElement>('#ways button'))
      way.hidden = !offered.includes(way.id);
    if (!element('primary').hidden) show('primary');
  });
  ipcRenderer.on('native-login:unsaved', () => {
    element('unsaved').hidden = false;
  });
  const say = ({ step, seconds }: Step) => {
    const known = ['offline', 'unavailable', 'wait', 'again', 'ended'].find(
      (one) => one === step
    );
    const words = status.dataset[known ?? (isSecond() ? 'code' : 'refused')];
    const minutes = Math.max(1, Math.ceil(Number(seconds) / 60) || 1);
    write((words ?? '').replace('{n}', String(minutes)), true);
    markBad(known === undefined);
    // The words name this button. And not everybody has an app for codes.
    if (known === 'unavailable' || (!known && isSecond()))
      element('website').hidden = false;
  };
  const controls = () =>
    document.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
      'main input, main button'
    );
  const begin = () => {
    busy = true;
    for (const control of controls()) control.disabled = true;
    write(status.dataset.busy ?? '');
    markBad(false);
  };
  const finish = (answer: Step) => {
    busy = false;
    for (const control of controls()) control.disabled = false;
    const { step, number, email } = answer;
    if (step === 'waiting') element('number').textContent = String(number);
    if (step === 'account') element('who').textContent = String(email);
    const next = (['factor', 'waiting', 'account', 'primary'] as const).find(
      (view) => view === step
    );
    if (next) {
      show(next);
      write('');
    } else {
      // Without the browser's page or the person's word the form begins again.
      if (!isSecond() || step === 'again' || step === 'ended') show('primary');
      say(answer);
    }
    if (isSecond()) input('proof').focus();
    else if (step === 'waiting') element('reopen').focus();
    // The app has just come to the front, so a key may still be down. Nothing
    // is chosen for the person, and the next Tab leads to "Continue".
    else if (step === 'account') element('asked').focus();
    else input(input('email').value ? 'secret' : 'email').focus();
  };
  const send = async (action: string, values?: unknown) => {
    if (busy) return;
    begin();
    let answer: Step = { step: 'refused' };
    try {
      answer = await ipcRenderer.invoke('native-login:submit', action, values);
    } catch {
      // The panel has closed, or refused.
    }
    finish(answer);
  };
  /** What came back from the browser, without a press in this page. */
  ipcRenderer.on('native-login:answer', (_event, answer: Step) => {
    if (answer.step === 'busy') begin();
    else finish(answer);
  });
  for (const way of document.querySelectorAll('#ways button'))
    way.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      input('secret').value = '';
      void send('browser', way.id);
    });
  element('keep').addEventListener('keydown', (event) => {
    if (event.repeat) event.preventDefault();
  });
  element('keep').addEventListener('click', (event) => {
    if (event.isTrusted) void send('keep');
  });

  for (const id of ['primary', 'factor'])
    element(id).addEventListener('submit', (event) => {
      event.preventDefault();
      if (!event.isTrusted || busy) return;
      const field = input(id === 'primary' ? 'secret' : 'proof');
      const { value } = field;
      field.value = '';
      const given =
        id === 'primary'
          ? { identifier: input('email').value, password: value }
          : value;
      void send(id, given);
    });
  for (const id of ['website', 'forgot', 'change', 'reopen', 'stranger'])
    element(id).addEventListener('click', (event) => {
      if (!event.isTrusted || busy) return;
      const isNew = id === 'change' || id === 'stranger';
      if (isNew || id === 'website')
        for (const name of ['secret', 'proof']) input(name).value = '';
      if (isNew) input('email').value = '';
      ipcRenderer.send(`native-login:${id === 'stranger' ? 'change' : id}`);
      if (!isNew) return;
      show('primary');
      write('');
      markBad(false);
      input('email').focus();
    });
});
