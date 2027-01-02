import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
} from 'react';
import type {
  SideColour,
  SideGroup,
  SideList,
  SideRow,
} from '../../../../../src/shared/side/list';
import type { Icon } from '../../../../../src/page/icons';
import { onClear } from '../../this-mac';
import type { Part } from './library';

/** A folded sidebar shows nothing of a row without one of these. */
type PanelRow = SideRow & ({ icon: Icon } | { colour: SideColour });

export interface Panel {
  part: Part;
  groups: (Omit<SideGroup, 'rows'> & { rows: PanelRow[] })[];
  selected?: string;
  create?: SideList['create'];
  add?: () => void;
  menus?: SideList['menus'];
  remove?: (id: string) => void;
  open: (id: string) => void;
}

const Session = createContext<{
  places: Map<string, unknown>;
  show: (panel?: Panel) => void;
} | null>(null);

/** Only choices are kept between pages. Query clients and records leave with the page. */
export function ModuleSession({
  children,
}: {
  children: (panel?: Panel) => ReactNode;
}) {
  const [panel, show] = useState<Panel>();
  const [session] = useState(() => ({
    places: new Map<string, unknown>(),
    show,
  }));
  useLayoutEffect(
    () =>
      onClear(() => {
        session.places.clear();
        show(undefined);
      }),
    [session]
  );
  return <Session value={session}>{children(panel)}</Session>;
}

export function usePanel(panel: Panel | undefined) {
  const session = useContext(Session);
  useLayoutEffect(() => {
    if (!session) return;
    session.show(panel);
    return () => session.show(undefined);
  }, [session, panel]);
}

/** A lock, account change or leaving Lumen discards these choices. */
export function useModuleChoice<T>(key: string, initial: T) {
  const session = useContext(Session);
  const [value, setValue] = useState<T>(() =>
    session?.places.has(key) ? (session.places.get(key) as T) : initial
  );
  useLayoutEffect(() => {
    if (!session) return;
    session.places.set(key, value);
  }, [session, key, value]);
  return [value, setValue] as const;
}
