import type { StyleProp, ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import { openLink } from '../open-link';
import { PLAYER_ORIGIN, staysInPage } from './web-page';

/** Shows one picture or video of a message, and never another page. */
export function WebFrame(props: {
  testID: string;
  label: string;
  html: string;
  zooms?: boolean;
  /** Where a tap on a link inside leads; without it such taps do nothing. */
  page?: string;
  onError?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { page, zooms = false } = props;
  return (
    <WebView
      testID={props.testID}
      accessibilityLabel={props.label}
      style={props.style}
      source={{ html: props.html, baseUrl: PLAYER_ORIGIN }}
      // Every address reaches the check below; an unlisted one would otherwise
      // open in the system browser.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
        if (staysInPage(url)) return true;
        // A player may load parts of its own inside its frame.
        if (isTopFrame === false) return url.startsWith('https://');
        if (page) void openLink(page, page);
        return false;
      }}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      cacheEnabled={false}
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      // Otherwise iOS shows no first picture. Only the YouTube page, opened by a
      // tap, starts by itself.
      mediaPlaybackRequiresUserAction={false}
      scrollEnabled={zooms}
      setBuiltInZoomControls={zooms}
      setDisplayZoomControls={false}
      onError={props.onError}
    />
  );
}
