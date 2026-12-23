/** The file with the other pages could not be read, for example because Lumen was updated while this window was open. */
export class PagesMissing extends Error {}

/** The browser remembers a file it could not read, so only opening Lumen again helps. The page says so. */
export const loadPages = () => import('../pages').catch((cause: unknown) => {
  throw new PagesMissing('The other pages could not be read', { cause });
});

/** Whether a page, or a part of one that has its own file, could not be read. Chrome, Safari and Firefox each say it their way. */
export const fileMissing = (error: unknown) => error instanceof PagesMissing ||
  (error instanceof Error && /dynamically imported module|importing a module script failed/i.test(error.message));
