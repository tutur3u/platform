import { ScrollView, StyleSheet, Text as Plain, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { MessageBlock, MessageSpan } from '../../data/message';
import { useStrings } from '../../l10n/context';
import type { OpenedMessage } from '../../state/notices';
import { formatMoment } from '../format';
import { openLink } from '../open-link';
import { ErrorView, SkeletonList, useRefresher } from '../state-views';
import { fontFamilies, useBrandTheme } from '../theme';
import { MessageFile, YouTubeVideo } from './message-files';

/** One message of the center: its words, pictures and videos in order. */
export function MessageScreen(props: {
  opened: OpenedMessage;
  onReload: () => Promise<void>;
  onSignOut: () => void;
}) {
  const { language } = useStrings();
  const { colors } = useBrandTheme();
  const { opened, onReload } = props;
  const refresher = useRefresher(onReload);
  const { message, notice } = opened;
  if (opened.failure) {
    return (
      <ErrorView
        failure={opened.failure}
        onRetry={() => void onReload()}
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (!message) return <SkeletonList refresher={refresher} />;
  return (
    <ScrollView
      testID="message"
      contentContainerStyle={styles.page}
      refreshControl={notice.rich ? refresher : undefined}
    >
      <View style={styles.head}>
        <Text
          variant="headlineSmall"
          accessibilityRole="header"
          style={{ color: colors.primary }}
        >
          {message.title}
        </Text>
        <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
          {formatMoment(message.createdAt, language)}
        </Text>
      </View>
      <Blocks blocks={message.blocks} />
    </ScrollView>
  );
}

export function Blocks({ blocks }: { blocks: MessageBlock[] }) {
  // The order never changes while a message is open.
  return blocks.map((block, index) => <Block key={index} block={block} />);
}

function Block({ block }: { block: MessageBlock }) {
  const { colors } = useBrandTheme();
  switch (block.type) {
    case 'text':
      return (
        <Text
          variant={block.heading ? 'titleLarge' : 'bodyLarge'}
          accessibilityRole={block.heading ? 'header' : undefined}
          style={block.heading ? { color: colors.primary } : null}
          selectable
        >
          {block.spans.map((span, index) => (
            <Span key={index} span={span} heading={block.heading} />
          ))}
        </Text>
      );
    case 'list': {
      const { start } = block;
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              <Text variant="bodyLarge" style={styles.marker}>
                {start === null ? '•' : `${start + index}.`}
              </Text>
              <View style={styles.content}>
                <Blocks blocks={item} />
              </View>
            </View>
          ))}
        </View>
      );
    }
    case 'file':
      return <MessageFile {...block} />;
    case 'youtube':
      return <YouTubeVideo videoId={block.videoId} />;
  }
}

function Span({ span, heading }: { span: MessageSpan; heading: boolean }) {
  const { colors } = useBrandTheme();
  const { bold, href, italic, text, underline } = span;
  // Each style is a font file of its own; the system would not slant these.
  const fontFamily = heading
    ? italic
      ? fontFamilies.headingItalic
      : fontFamilies.heading
    : bold
      ? italic
        ? fontFamilies.strongItalic
        : fontFamilies.strong
      : italic
        ? fontFamilies.italic
        : fontFamilies.body;
  // React Native's own Text keeps the size and color of the words around it.
  return (
    <Plain
      style={[
        { fontFamily },
        (underline || href) && styles.underline,
        href ? { color: colors.primary } : null,
      ]}
      accessibilityRole={href ? 'link' : undefined}
      onPress={href ? () => void openLink(href, href) : undefined}
    >
      {text}
    </Plain>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 32, gap: 12 },
  head: { gap: 4, marginBottom: 4 },
  list: { gap: 6 },
  item: { flexDirection: 'row', gap: 8 },
  marker: { minWidth: 20, textAlign: 'right' },
  content: { flex: 1, gap: 6 },
  underline: { textDecorationLine: 'underline' },
});
