import RoomPage from '@tuturuuu/meet-core/routes/[locale]/r/[code]/page.tsx';
import type { ComponentProps } from 'react';

export { generateMetadata } from '@tuturuuu/meet-core/routes/[locale]/r/[code]/page.tsx';

/** Meet serves `/api/meet-call/{id}/ai-settings`, so its calls show the panel. */
export default function MeetRoomPage(
  props: Omit<ComponentProps<typeof RoomPage>, 'meetingAiSettings'>
) {
  return RoomPage({ ...props, meetingAiSettings: true });
}
