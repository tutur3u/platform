import { TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  type ComponentType,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from 'react';
import type {
  Closed,
  Place,
  Read,
  Source,
} from '../../../../src/shared/places/contract';
import { modeOf } from '../../../../src/shared/places/modes';
import { Message } from '../app/boundary';
import { Loading } from '../components/loading';
import { useI18n } from '../i18n';
import { call, onChange, onClear } from '../this-mac';
import { WORKSPACE_PAGES } from './pages';
import {
  askAgain,
  type Call,
  placeHere,
  workspaceSource,
} from './workspace-source';

/** Where the page of an app works. Null: nobody has said it yet. */
export type Here = Read<Place> | null;
const MAC: Here = {
  is: 'here',
  value: { word: 'mac', is: 'mac', name: '' },
};
export const isMac = (here: Here): boolean =>
  here?.is === 'here' && here.value.is === 'mac';

/**
 * A page that is open keeps its place, whatever is said later: something typed
 * in it belongs there. The window loads it anew for another place.
 */
export const nextHere = (now: Here, said: Here): Here =>
  now?.is === 'here' ? now : said;

const ask: Call = (name, value) => call(name, value as object, 'unknown');

/**
 * Tells where the page works, and again whenever that may be another place.
 * Null: somebody else is signed in, so nothing of the one before may stay.
 */
export function followPlace(
  look: () => Promise<Read<Place>>,
  tell: (here: Here) => void,
  news = { onChange, onClear }
): () => void {
  let turn = 0;
  const askFor = async () => {
    const mine = turn;
    const read = await look();
    // An answer for the person before is worth nothing now.
    if (mine === turn) tell(read);
  };
  void askFor();
  const ends = [
    news.onChange(() => void askFor()),
    news.onClear((reason) => {
      if (reason !== 'account') return;
      turn += 1;
      tell(null);
    }),
  ];
  return () => {
    turn += 1;
    for (const end of ends) end();
  };
}

export function usePlaceHere(app: string | undefined, by = ask) {
  const isPlaced = app !== undefined && modeOf(app) !== 'off';
  const placed = isPlaced ? app : null;
  const [said, setSaid] = useState<{ app: string; here: Here } | null>(null);
  const [turn, look] = useReducer((count: number) => count + 1, 0);
  const again = () => {
    if (placed !== null) void askAgain(placed, by, look);
  };
  useEffect(() => {
    if (placed === null) return;
    return followPlace(
      () => placeHere(placed, by),
      (here) =>
        setSaid((now) => {
          if (here === null) return null;
          const before = now?.app === placed ? now.here : null;
          return { app: placed, here: nextHere(before, here) };
        })
    );
  }, [placed, by, turn]);
  if (placed === null) return { here: MAC, again };
  return { here: said?.app === placed ? said.here : null, again };
}

const views = new Map<string, ComponentType<{ source: Source }>>();
/**
 * What the app draws for a workspace. Null: it is still loading. Without `lazy`:
 * once React has shown the word for "loading" in place of something lazy, it
 * holds back what comes after it for 300 ms, and every opening starts anew.
 */
function useViewOf(app: string) {
  const [, draw] = useReducer((count: number) => count + 1, 0);
  const [failed, setFailed] = useState<{ app: string; error: unknown }>();
  const View = views.get(app) ?? null;
  useEffect(() => {
    if (View || !Object.hasOwn(WORKSPACE_PAGES, app)) return;
    let isOver = false;
    WORKSPACE_PAGES[app]?.().then(
      (it) => {
        views.set(app, it);
        if (!isOver) draw();
      },
      (error: unknown) => {
        if (!isOver) setFailed({ app, error });
      }
    );
    return () => {
      isOver = true;
    };
  }, [app, View]);
  // The frame says so, and a click there opens the page anew.
  if (failed?.app === app) throw failed.error;
  return View;
}

const wordsFor = (why: Closed | 'gone') =>
  ['offline', 'sign-in', 'no-access', 'stopped'].includes(why)
    ? (why as 'offline' | 'sign-in' | 'no-access' | 'stopped')
    : 'failed';

/** The page of an app for a workspace, or why there is none now. */
export function PlacedPage({
  app,
  here,
  again,
}: {
  app: string;
  here: Here;
  again: () => void;
}) {
  const { t } = useI18n();
  const place = here?.is === 'here' ? here.value : null;
  const source = useMemo(
    () => place && workspaceSource(app, place, ask),
    [app, place]
  );
  const View = useViewOf(app);
  const loading = app === 'calendar' || app === 'tasks' ? (
    <Loading className="p-4" srLabel={t('ownHome.loading')} />
  ) : null;
  if (here === null) return loading;
  if (source && View) return <View key={source.place.word} source={source} />;
  if (source && Object.hasOwn(WORKSPACE_PAGES, app)) return loading;
  const why = wordsFor(here.is === 'closed' ? here.why : 'gone');
  return (
    <Message
      icon={TriangleAlert}
      title={t(`placed.${why}`)}
      hint={t(`placed.${why}Hint`)}
    >
      <Button className="mt-2" onClick={again}>
        {t('frame.again')}
      </Button>
    </Message>
  );
}
