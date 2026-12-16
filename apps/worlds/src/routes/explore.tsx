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
  const selected = HALL_BOOTHS.find((item) => item.number === booth);
  return (
    <ExploreHallView
      key={selected?.id}
      initialBoothId={selected?.id}
      locale={useWorldsLocale()}
      connect={connectHallRoom}
    />
  );
}
