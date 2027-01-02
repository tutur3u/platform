import { type ReactNode, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Icon, IconButton, Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MessageFileKind } from '../../data/message';
import { useStrings } from '../../l10n/context';
import { useBrandTheme } from '../theme';
import { WebFrame } from './web-frame';
import {
  imagePage,
  playerPage,
  videoPage,
  youTubePage,
  youTubePicture,
} from './web-page';

/** Keeps a file's place while it loads, and on wide screens keeps it in view. */
function Frame({ ratio, children }: { ratio: number; children: ReactNode }) {
  const { colors } = useBrandTheme();
  return (
    <View
      style={[
        styles.frame,
        {
          aspectRatio: ratio,
          maxWidth: Math.min(640, 640 * ratio),
          backgroundColor: colors.surfaceVariant,
        },
      ]}
    >
      {children}
    </View>
  );
}

function Missing({ kind }: { kind: MessageFileKind }) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  return (
    <View style={[styles.missing, { borderColor: colors.outlineVariant }]}>
      <Icon
        source={kind === 'image' ? 'broken-image' : 'videocam-off'}
        size={24}
        color={colors.onSurfaceVariant}
      />
      <Text variant="bodyMedium" style={styles.fill}>
        {t(kind === 'image' ? 'imageMissing' : 'videoMissing')}
      </Text>
    </View>
  );
}

export function MessageFile(props: {
  kind: MessageFileKind;
  url: string | null;
  ratio: number;
}) {
  const { kind, url, ratio } = props;
  const { t } = useStrings();
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <Missing kind={kind} />;
  const fail = () => setFailed(true);
  return (
    <Frame ratio={ratio}>
      {kind === 'image' ? (
        <Picture url={url} onError={fail} />
      ) : (
        <WebFrame
          testID="messageVideo"
          label={t('video')}
          html={videoPage(url)}
          onError={fail}
          style={styles.web}
        />
      )}
    </Frame>
  );
}

function Picture({ url, onError }: { url: string; onError: () => void }) {
  const { t } = useStrings();
  const [open, setOpen] = useState(false);
  const { top, right } = useSafeAreaInsets();
  const close = () => setOpen(false);
  return (
    <>
      <Pressable
        testID="messageImage"
        accessibilityRole="imagebutton"
        accessibilityLabel={t('openImage')}
        onPress={() => setOpen(true)}
        style={styles.fill}
      >
        <Image
          source={{ uri: url }}
          resizeMode="contain"
          onError={onError}
          style={styles.fill}
        />
      </Pressable>
      <Modal
        visible={open}
        animationType="fade"
        onRequestClose={close}
        supportedOrientations={['portrait', 'landscape']}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <View style={styles.viewer}>
          <WebFrame
            testID="imageViewer"
            label={t('image')}
            html={imagePage(url)}
            zooms
            style={styles.web}
          />
          <IconButton
            testID="closeImage"
            icon="close"
            accessibilityLabel={t('close')}
            iconColor="#ffffff"
            containerColor="#000000b3"
            size={28}
            onPress={close}
            style={[styles.close, { top: top + 8, right: right + 8 }]}
          />
        </View>
      </Modal>
    </>
  );
}

/** YouTube's player loads only after a tap. */
export function YouTubeVideo({ videoId }: { videoId: string }) {
  const { t } = useStrings();
  const [playing, setPlaying] = useState(false);
  return (
    <Frame ratio={16 / 9}>
      {playing ? (
        <WebFrame
          testID="youtubePlayer"
          label={t('video')}
          html={playerPage(videoId)}
          page={youTubePage(videoId)}
          style={styles.web}
        />
      ) : (
        <Pressable
          testID="youtube"
          accessibilityRole="button"
          accessibilityLabel={t('playVideo')}
          onPress={() => setPlaying(true)}
          style={styles.fill}
        >
          <Image
            source={{ uri: youTubePicture(videoId) }}
            resizeMode="cover"
            style={styles.fill}
          />
          <View style={styles.play} pointerEvents="none">
            <View style={styles.disc}>
              <Icon source="play-arrow" size={40} color="#ffffff" />
            </View>
          </View>
        </Pressable>
      )}
    </Frame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: { width: '100%', borderRadius: 8, overflow: 'hidden' },
  web: { flex: 1, backgroundColor: '#000000' },
  missing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderWidth: 1,
    borderRadius: 8,
  },
  viewer: { flex: 1, backgroundColor: '#000000' },
  close: { position: 'absolute' },
  play: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disc: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000b3',
  },
});
