// Read before every other file of the desktop service, so that no library can keep a `fetch` from before.
import { gate } from './offline';

gate();
