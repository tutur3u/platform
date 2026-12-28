import { useContext, useEffect, useLayoutEffect, useRef } from 'react';
import type { OwnSide } from '../../../../src/shared/own-calls';
import type {
  OwnSidebar,
  SideEvent,
  SideList,
} from '../../../../src/shared/side/list';
import { hasMoved } from '../../../../src/shared/side/moved';
import { plainList } from '../../../../src/shared/side/plain';
import { RegisterCommand } from './title-actions';

type WithSide = OwnSide & { readonly side?: OwnSidebar };
const side = () =>
  typeof window === 'undefined'
    ? undefined
    : (window.tuturuuu as WithSide | undefined)?.side;

export { plain, plainList } from '../../../../src/shared/side/plain';

/**
 * The list from before, while a newer one is read. It names no chosen row that
 * it does not hold.
 */
export const stillShown = (list: SideList, chosen?: string): SideList => ({
  ...list,
  selected: list.groups.some(({ rows }) => rows.some(({ id }) => id === chosen))
    ? chosen
    : undefined,
  heard: undefined,
});

const send = (list: SideList | null) => side()?.show(list && plainList(list));

/**
 * Shows this list in the sidebar for as long as the app's page is there. Give
 * the same object while nothing has changed (`useMemo`): each new one is sent.
 * False: there is no shared sidebar here, so the app shows its own list.
 */
export function useSide(
  list: SideList | null,
  onEvent: (event: SideEvent) => void
): boolean {
  const latest = useRef({ list, onEvent });
  latest.current = { list, onEvent };
  // The page owns the command. Register only its visible state, so list refreshes
  // do not remount the button or leave an old handler in the window.
  const register = useContext(RegisterCommand);
  const { id, text, isOff } = list?.create ?? {};
  const app = list?.app;
  useLayoutEffect(() => {
    if (!register || !side() || !id || !text || app === 'chat') return;
    register({
      label: text,
      disabled: !!isOff,
      run() {
        const current = latest.current;
        const action = current.list?.create;
        if (!action || action.id !== id || current.list?.app !== app) return;
        if (!action.isOff) current.onEvent({ is: 'do', action: id });
      },
    });
    return () => register(null);
  }, [app, id, text, isOff, register]);
  useEffect(
    () => side()?.onEvent((event) => latest.current.onEvent(event)),
    []
  );
  useEffect(() => side()?.onAsk(() => send(latest.current.list)), []);
  useEffect(() => {
    send(list);
  }, [list]);
  useEffect(() => () => side()?.show(null), []);
  return side() !== undefined;
}

export const focusSide = (where: 'search' | 'selected') => side()?.focus(where);

/** Whether this window has the shared sidebar. It stays so while the page is there. */
export const hasSide = () => side() !== undefined;

/** The list of this app stands in the sidebar of the window. Then no column beside the page shows it too. */
export const isInSide = (app: string) => hasSide() && hasMoved(app);
