import { Link, MapPin, Video } from '@tuturuuu/icons';
import type { LocationLink } from './location-link';

/** The icon for each kind of event location link. */
export const LOCATION_LINK_ICON: Record<LocationLink['kind'], typeof MapPin> = {
  meet: Video,
  link: Link,
  maps: MapPin,
};
