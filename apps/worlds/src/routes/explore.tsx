import { createFileRoute } from '@tanstack/react-router';
import { ExploreHallView } from '../components/explore/ExploreHallView.tsx';
import { HALL_BOOTHS } from '../components/explore/explore-model.ts';
import { connectHallRoom } from '../components/explore/explore-room.ts';
import { useWorldsLocale } from '../lib/route-state.ts';

export const Route = createFileRoute('/explore')({
  validateSearch: (search: Record<string, unknown>) => ({
    booth: HALL_BOOTHS.find(
      ({ number }) => search.booth === number || search.booth === String(number)
    )?.number,
  }),
  component: ExploreRoute,
});

// The hall joins the room socket at ROOM_SOCKET_PATH and signs in through
// WORLDS_LOGIN_PATH, so Explore stays available without consolidation.
function ExploreRoute() {
  const { booth } = Route.useSearch();
  const navigate = Route.useNavigate();
  const selected = HALL_BOOTHS.find((item) => item.number === booth);
  return (
    <ExploreHallView
      boothId={selected?.id ?? null}
      // Keeps reload, sharing and the language links on the open booth.
      onBoothChange={(number) =>
        void navigate({
          search: (previous) => ({ ...previous, booth: number ?? undefined }),
          replace: true,
          resetScroll: false,
        })
      }
      locale={useWorldsLocale()}
      connect={connectHallRoom}
    />
  );
}
