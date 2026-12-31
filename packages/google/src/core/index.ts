import type { calendar_v3 } from 'googleapis';
import { google } from 'googleapis';

// Without a window the Google client loads node-fetch. In the Workers runtime
// that loses the response headers, so Google's JSON arrives as plain text.
class OAuth2Client extends google.auth.OAuth2 {
  constructor(...args: ConstructorParameters<typeof google.auth.OAuth2>) {
    super(...args);
    this.transporter.defaults.fetchImplementation ??= (input, init) =>
      globalThis.fetch(input, init);
  }
}

export type { calendar_v3 };
export { google, OAuth2Client };
