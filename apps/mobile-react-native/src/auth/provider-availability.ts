import { type Fetch, send } from '../data/request';
import { isRecord } from '../logic/shared/json';
import { Store } from '../state/store';
import type { Provider } from './provider-identity';

export const SIGN_IN_SETTINGS_PATH = '/api/v1/auth/otp/settings';

/**
 * The provider buttons to show: those the phone supports, once the server says
 * that provider sign-in is on. No answer, or any other one, hides them. Email
 * and password never wait for this.
 */
export class ProviderAvailability extends Store<readonly Provider[]> {
  private watchers = 0;
  /** Bumped by every read, so an older answer never replaces a newer one. */
  private latest = 0;

  constructor(
    private readonly options: {
      supported: readonly Provider[];
      apiBase: string;
      platform: 'ios' | 'android';
      fetch: Fetch;
    }
  ) {
    super([]);
  }

  /** Subscribes a sign-in screen, and asks the server as it opens. */
  readonly watch = (listener: () => void): (() => void) => {
    const stop = this.subscribe(listener);
    this.watchers++;
    void this.refresh();
    return () => {
      this.watchers--;
      stop();
    };
  };

  /**
   * Asks again for a sign-in screen without buttons, for example after the
   * phone was offline. Visible buttons stay, because a provider's own sheet
   * also sends the app to the background and back.
   */
  resume(): void {
    if (this.watchers > 0 && this.getSnapshot().length === 0) {
      void this.refresh();
    }
  }

  async refresh(): Promise<void> {
    const { supported } = this.options;
    if (supported.length === 0) return;
    const read = ++this.latest;
    const enabled = await this.isEnabled();
    if (read === this.latest) this.set(enabled ? supported : []);
  }

  private async isEnabled(): Promise<boolean> {
    const { apiBase, platform, fetch } = this.options;
    const url = `${apiBase.replace(/\/+$/, '')}${SIGN_IN_SETTINGS_PATH}?client=mobile&platform=${platform}`;
    try {
      const { status, body } = await send(fetch, url, {
        headers: { Accept: 'application/json' },
      });
      const settings: unknown = status === 200 ? JSON.parse(body) : null;
      return isRecord(settings) && settings.providerLoginEnabled === true;
    } catch {
      return false;
    }
  }
}
