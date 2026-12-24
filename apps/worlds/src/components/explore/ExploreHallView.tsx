import { Input } from '@tuturuuu/ui/input';
import { useEffect, useId, useRef, useState } from 'react';
import {
  createWorldsTranslator,
  type WorldsLocale,
} from '../../i18n/messages.ts';
import type { RoomState } from '../../multiplayer/room-client.ts';
import { SearchIcon } from '../shell/icons.tsx';
import {
  WORLDS_LOGIN_PATH,
  withWorldsLocale,
  worldsSectionHref,
} from '../shell/paths.ts';
import { isTypingTarget, useSlashFocus } from '../shell/use-slash-focus.ts';
import { ExploreBoothDrawer } from './ExploreBoothDrawer.tsx';
import { boothButtonId, ExploreHallMap } from './ExploreHallMap.tsx';
import { ExploreMultiplayerHud } from './ExploreMultiplayerHud.tsx';
import {
  boothForEnter,
  checkMove,
  filterBooths,
  HALL_BOOTHS,
  keyDirection,
  objectLabel,
} from './explore-model.ts';
import {
  connectHallRoom,
  type ExploreRoomConnection,
  type ExploreRoomConnector,
} from './explore-room.ts';
import { type HallSignIn, hallSignIn } from './explore-sign-in.ts';

export type ExploreHallViewProps = {
  locale: WorldsLocale;
  initialQuery?: string;
  /** The booth named by the URL. A change opens or closes the drawer. */
  boothId?: string | null;
  /** Reports the booth a visitor opens or closes, to keep the URL current. */
  onBoothChange?: (number: number | null) => void;
  /** Replaces the room socket, for tests and previews. */
  connect?: ExploreRoomConnector;
  /** Replaces the way back through sign-in, for tests and previews. */
  signIn?: HallSignIn;
  initialRoom?: RoomState;
};

export function ExploreHallView({
  locale,
  initialQuery = '',
  boothId = null,
  onBoothChange,
  connect = connectHallRoom,
  signIn = hallSignIn,
  initialRoom = { status: 'idle' },
}: ExploreHallViewProps) {
  const t = createWorldsTranslator(locale);
  const [query, setQuery] = useState(initialQuery);
  const [selected, setSelected] = useState(
    boothId ? { id: boothId, focus: false } : null
  );
  // Follow URL changes without remounting, which would drop the room socket.
  const [urlBoothId, setUrlBoothId] = useState(boothId);
  if (urlBoothId !== boothId) {
    setUrlBoothId(boothId);
    if ((selected?.id ?? null) !== boothId)
      setSelected(boothId ? { id: boothId, focus: false } : null);
  }
  const [room, setRoom] = useState<RoomState>(initialRoom);
  const [notice, setNotice] = useState<string | null>(null);
  const connection = useRef<ExploreRoomConnection | null>(null);
  const roomStep = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const searchId = useId();
  useSlashFocus(search);
  useEffect(() => {
    // Back from the sign-in that a join started: join, but never start another.
    if (signIn.takeReturn()) join(false);
    return () => {
      roomStep.current += 1;
      connection.current?.dispose();
    };
  }, []);

  const matches = query.trim() ? filterBooths(query, t) : null;
  const matchedIds = matches && new Set(matches.map((booth) => booth.id));
  const booth = HALL_BOOTHS.find((item) => item.id === selected?.id);
  const self = room.status === 'joined' ? room.self : undefined;

  function move(dx: number, dz: number) {
    if (room.status !== 'joined') return;
    const check = checkMove(room.self, dx, dz);
    if (check.status === 'clear') {
      setNotice(null);
      connection.current?.move(dx, dz);
    } else {
      setNotice(
        check.status === 'wall'
          ? t('explore.hud.blocked_wall')
          : t('explore.hud.blocked', { name: objectLabel(check.object, t) })
      );
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || room.status !== 'joined') return;
      const direction = keyDirection(event.key);
      if (!direction) return;
      event.preventDefault();
      move(...direction);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function join(maySignIn: boolean) {
    connection.current?.dispose();
    setNotice(null);
    let wasJoined = false;
    connection.current = connect((state) => {
      const step = ++roomStep.current;
      wasJoined ||= state.status === 'joined';
      if (state.status !== 'unavailable' || wasJoined || !maySignIn) {
        setRoom(state);
        return;
      }
      // The join failed: find out whether only the sign-in is over.
      void signIn.isOver().then((over) => {
        if (step !== roomStep.current) return;
        if (over) signIn.start(loginHref);
        else setRoom(state);
      });
    });
  }

  function openBooth(item: { id: string; number: number }) {
    setSelected({ id: item.id, focus: true });
    onBoothChange?.(item.number);
  }

  function closeBooth() {
    const id = selected?.id;
    setSelected(null);
    onBoothChange?.(null);
    if (id) document.getElementById(boothButtonId(id))?.focus();
  }

  const hallHref = worldsSectionHref('explore');
  // Signing in returns to the hall with the same booth and language.
  const returnTo = withWorldsLocale(
    booth ? `${hallHref}?booth=${booth.number}` : hallHref,
    locale
  );
  const loginHref = withWorldsLocale(
    `${WORLDS_LOGIN_PATH}?nextUrl=${encodeURIComponent(returnTo)}`,
    locale
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="font-semibold text-2xl tracking-tight">
          {t('explore.title')}
        </h1>
        <div role="search" className="relative w-full md:w-80">
          <label htmlFor={searchId} className="sr-only">
            {t('explore.booth_search_label')}
          </label>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={search}
            id={searchId}
            type="search"
            inputMode="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
              if (event.key !== 'Enter' || !matches) return;
              const match = boothForEnter(query, matches);
              if (match) openBooth(match);
            }}
            placeholder={t('explore.booth_search_placeholder')}
            autoComplete="off"
            className="pl-9"
          />
        </div>
      </div>
      <p role="status" className="min-h-5 text-muted-foreground text-sm">
        {matches &&
          (matches.length > 0
            ? t('explore.booth_matches', {
                count: matches.length,
                total: HALL_BOOTHS.length,
              })
            : t('explore.no_booth_matches'))}
      </p>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <ExploreHallMap
            t={t}
            matchedIds={matchedIds}
            selectedId={booth?.id ?? null}
            onSelect={openBooth}
            self={self}
            peers={room.status === 'joined' ? room.peers : []}
          />
        </div>
        <div className="min-w-0 space-y-4">
          <ExploreMultiplayerHud
            t={t}
            room={room}
            loginHref={loginHref}
            notice={notice}
            onJoin={() => join(true)}
            onLeave={() => connection.current?.leave()}
            onMove={move}
          />
          {booth && (
            <ExploreBoothDrawer
              t={t}
              locale={locale}
              booth={booth}
              self={self}
              autoFocus={selected?.focus}
              onClose={closeBooth}
            />
          )}
        </div>
      </div>
    </div>
  );
}
