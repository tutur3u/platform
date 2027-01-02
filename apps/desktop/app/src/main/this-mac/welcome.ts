import type { Icon } from '../../page/icons.ts';
import { appLogo, type LogoApp } from '../../shared/apps/logos.ts';
import { MARK } from '../../shared/mark.ts';
import type { DeskOptions, Shown } from './desk-options.ts';
import type { MessageText } from './message-text.ts';
import { button, escaped } from './messages.ts';

type Point =
  | [logo: LogoApp, text: string]
  | [icon: Icon, colour: string, text: string];
const picture = (point: Point) =>
  point.length === 2
    ? appLogo(point[0])
    : `<span class="${point[1]}"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${point[0]}"></use></svg></span>`;
const card = (title: string, points: Point[], text: string, end: string) =>
  `<section><h2>${escaped(title)}</h2><ul>${points
    .map((point) => `<li>${picture(point)}${escaped(point.at(-1) ?? '')}</li>`)
    .join('')}</ul><p>${escaped(text)}</p>${end}</section>`;

type Choices = {
  signIn(): void;
  start: (() => void) | null;
  openLumen: (() => void) | null;
};

/** The first page of the app, for somebody who is signed out. */
export function welcome(
  { welcome: t, signIn }: MessageText,
  { signIn: onSignIn, start, openLumen }: Choices
): Shown {
  const actions: Shown['actions'] = { 'sign-in': onSignIn };
  const preview: Point[] = openLumen ? [['lumen', t.lumen]] : [];
  let without = '';
  if (start) {
    actions.start = start;
    without = card(
      t.without,
      [['tasks', t.tasks], ['calendar', t.calendar], ...preview],
      t.withoutText,
      button(['start', t.start, 'main'])
    );
  } else if (openLumen) {
    actions.lumen = openLumen;
    without = card(
      t.without,
      preview,
      t.lumenText,
      button(['lumen', t.openLumen])
    );
  }
  const body = `<div class="app"><main class="welcome">${MARK}<h1>${escaped(t.title)}</h1><p>${escaped(without ? t.choose : t.onlySignIn)}</p><div class="ways">${card(
    signIn,
    [
      ['people', 'purple', t.people],
      ['folder', 'blue', start ? t.everywhere : t.everywhereElse],
    ],
    t.account,
    button(['sign-in', signIn, 'main'])
  )}${without}</div></main></div>`;
  return { body, actions };
}

export function welcomeScreen(
  text: MessageText,
  { firstStart, openLumen, signIn }: DeskOptions,
  address: () => string | undefined,
  home: () => void
): Shown {
  const choose = (open: () => void) => () => {
    firstStart.done();
    open();
  };
  return welcome(text, {
    signIn: () => signIn(address()),
    start: firstStart.hasPlanner ? choose(home) : null,
    openLumen: openLumen && choose(openLumen),
  });
}
