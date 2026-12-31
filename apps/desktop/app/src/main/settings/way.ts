import type { SettingsWay } from '../../shared/settings.ts';
import type { AppWindow } from '../app-window.ts';

/** Opens the place behind Settings that a click there has named. */
export function goTo(way: SettingsWay, window: AppWindow | null): void {
  // Nothing leads to Lumen's own settings, which have no page here.
  if (!window || way.to === 'lumen') return;
  if (way.to === 'app') {
    if (window.apps.own().includes(way.app)) window.apps.showHere(way.app);
  } else if (way.to === 'account') {
    if (window.apps.isSignedIn()) window.sidebar.openAccount(way.page);
  } else window.openApp(way.to === 'sign-in' ? 'user' : 'apps');
}
