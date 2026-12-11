type TasksLocale = 'en' | 'vi';

/**
 * The locale named by the first path segment, matching the server's
 * `resolveRequestLocale` precedence (path prefix before cookie).
 */
export function prefixedTasksLocale(path: string): TasksLocale | null {
  const [, first] = new URL(path, 'http://app.invalid').pathname.split('/');
  return first === 'en' || first === 'vi' ? first : null;
}

/**
 * Resolves the router locale without a server round trip after the first one
 * in a document. A prefixed path names its locale. An unprefixed path takes
 * the cookie or browser locale, which only changes with a document reload
 * (the language switcher reloads), so the browser keeps the first answer.
 * The server resolves every request, so no state is shared across requests.
 */
export function createTasksLocaleResolver(
  load: (path: string) => Promise<TasksLocale>,
  isBrowser: () => boolean = () => typeof window !== 'undefined'
) {
  let unprefixed: Promise<TasksLocale> | undefined;
  return (path: string): Promise<TasksLocale> => {
    if (!isBrowser()) return load(path);
    const prefixed = prefixedTasksLocale(path);
    if (prefixed) return Promise.resolve(prefixed);
    if (!unprefixed) {
      unprefixed = load(path);
      unprefixed.catch(() => {
        unprefixed = undefined;
      });
    }
    return unprefixed;
  };
}
