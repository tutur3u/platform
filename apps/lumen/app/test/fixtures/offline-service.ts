// The service of the desktop app, started from its source as the built program starts it.
import { serviceFailure, serviceMain } from '../../src/desktop-service';

await serviceMain().catch(serviceFailure);
