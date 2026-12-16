import SatelliteNotificationPopover from '@tuturuuu/satellite/notification-popover';
import { TTR_URL } from '@/constants/common';

export default function NotificationPopover({ userId }: { userId: string }) {
  return <SatelliteNotificationPopover userId={userId} webAppUrl={TTR_URL} />;
}
