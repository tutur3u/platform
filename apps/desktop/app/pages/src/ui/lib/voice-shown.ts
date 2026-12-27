import { desktopBridge } from '../components/desktop-updates';

/** Dictate and Talk are offered in a browser, not in the Mac app. */
export const voiceShown = () => !desktopBridge();
