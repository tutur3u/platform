import { createFileRoute } from '@tanstack/react-router';
import { ExploreHallView } from '../components/explore/ExploreHallView.tsx';
import { connectHallRoom } from '../components/explore/explore-room.ts';
import { useWorldsLocale } from '../lib/route-state.ts';

export const Route = createFileRoute('/explore')({ component: ExploreRoute });

// The hall joins the room socket at ROOM_SOCKET_PATH and signs in through
// WORLDS_LOGIN_PATH, so Explore stays available without consolidation.
function ExploreRoute() {
  return (
    <ExploreHallView locale={useWorldsLocale()} connect={connectHallRoom} />
  );
}
