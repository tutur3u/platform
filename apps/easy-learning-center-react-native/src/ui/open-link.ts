import { Linking, Share } from 'react-native';

/**
 * Opens a link in the app that handles it. A device without one, such as a
 * tablet without a phone app, offers `value` to copy or share instead.
 */
export async function openLink(url: string, value: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    await Share.share({ message: value }).catch(() => undefined);
  }
}
