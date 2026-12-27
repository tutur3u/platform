import { type ComponentType, lazy } from 'react';
import {
  appIn,
  needsNewDocument,
  SHARED_APPS,
} from '../../../../src/shared/apps/apart';
import { APP_PAGES, type AppPage, type ColumnProps } from './pages';

interface View {
  Page: ComponentType;
  Column?: ComponentType<ColumnProps>;
}

const views = new Map<AppPage, View>();

/** What a page is drawn with. One that is not loaded yet leaves its place empty until it is. */
export function viewOf(entry: AppPage): View {
  const known = views.get(entry);
  if (known) return known;
  const { page, column } = entry;
  const made = {
    Page: lazy(async () => ({ default: await page() })),
    ...(column && { Column: lazy(async () => ({ default: await column() })) }),
  };
  views.set(entry, made);
  return made;
}

/**
 * Loads an app's page and column before they are drawn. React shows what comes after an empty place only 300 ms
 * later, so a page that is there from the start is seen that much sooner.
 */
export async function loadView(app: string, pages = APP_PAGES) {
  const entry = pages.find((one) => one.app === app);
  if (!entry || views.has(entry)) return;
  const [Page, Column] = await Promise.all([entry.page(), entry.column?.()]);
  // One that is drawn already keeps what it is drawn with, and so what was typed in it.
  if (!views.has(entry)) views.set(entry, { Page, ...(Column && { Column }) });
}

/** The apps that open in this document too. Each is loaded by itself, so one that fails stops no other. */
export const loadOthers = (address: string, pages = APP_PAGES) =>
  Promise.allSettled(
    SHARED_APPS.filter((app) => !needsNewDocument(appIn(address), app)).map(
      (app) => loadView(app, pages)
    )
  );

/** The letters of the app's languages. Each part of a font is a file of its own. */
const LETTERS = 'aăđế';
/** Text that is drawn before its font is there changes its width when the font comes. */
const loadFont = () =>
  document.fonts.load(
    `1em ${getComputedStyle(document.body).fontFamily}`,
    LETTERS
  );

/** Waits for what makes the first frame complete, but never long, and not for what fails. */
export function atMost(ms: number, ...work: Promise<unknown>[]): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    void Promise.allSettled(work).then(() => {
      clearTimeout(timer);
      done();
    });
  });
}

/** All that the first frame shows. The look names the font, so the font can only be asked for after it. */
export async function beforeFirstFrame(
  app: string,
  showLook: () => Promise<unknown>,
  pages = APP_PAGES
) {
  const view = Promise.allSettled([loadView(app, pages)]);
  await showLook();
  await atMost(1_000, view, loadFont());
}
