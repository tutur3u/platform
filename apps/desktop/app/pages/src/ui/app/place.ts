import { useRouterState } from '@tanstack/react-router';

export const partsOf = (path: string) => path.split('/').filter(Boolean);

/** Whether this document was loaded for Settings. It then holds nothing else. */
const [first] = partsOf(location.hash.slice(1));
export const isSettingsHere = first === 'settings';
/** The same for the box that searches the whole app. */
export const isSearchHere = first === 'search';

/** Where the person is: `/forms/answers/3` gives `['forms', 'answers', '3']`. A link is `<a href="#/forms/answers/3">`. */
export function usePlace(): string[] {
  return partsOf(
    useRouterState({ select: ({ location }) => location.pathname })
  );
}
