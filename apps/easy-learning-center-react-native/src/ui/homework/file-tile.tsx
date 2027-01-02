import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from 'expo-audio';
import { type ReactNode, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Icon, IconButton, Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { FileKind, HandedFile } from '../../data/hand-in';
import { useStrings } from '../../l10n/context';
import type { StringKey } from '../../l10n/strings';
import type { Sending } from '../../state/homework-work';
import { formatLength } from '../format';
import type { IconName } from '../icon';
import { MessageFile } from '../messages/message-files';
import { openLink } from '../open-link';
import { spoken } from '../rows';
import { useBrandTheme } from '../theme';

const looks: Record<
  FileKind,
  { icon: IconName; name: StringKey; open: StringKey }
> = {
  image: { icon: 'image', name: 'image', open: 'openImage' },
  video: { icon: 'play-circle-outline', name: 'video', open: 'playVideo' },
  audio: { icon: 'mic', name: 'audio', open: 'playAudio' },
  pdf: { icon: 'picture-as-pdf', name: 'pdf', open: 'openPdf' },
};

type Shown = Pick<HandedFile, 'kind' | 'seconds' | 'url'>;

/** One handed in file: a picture, or a line that says what it is. */
export function FileTile(props: {
  file: HandedFile;
  /** Left out where the file can no longer be changed. */
  onRemove?: () => void;
}) {
  const { file } = props;
  const [open, setOpen] = useState(false);
  const remove = props.onRemove ? <Remove onPress={props.onRemove} /> : null;
  if (file.kind === 'audio' && file.url) {
    return <AudioTile file={file} url={file.url} remove={remove} />;
  }
  const { kind, url } = file;
  return (
    <>
      <Tile
        file={file}
        onPress={
          url
            ? () => (kind === 'pdf' ? void openLink(url, url) : setOpen(true))
            : undefined
        }
      >
        {remove}
      </Tile>
      {open && url && (kind === 'image' || kind === 'video') ? (
        <Viewer kind={kind} url={url} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

/** A file still on its way, or one that did not get through. */
export function SendingTile(props: {
  item: Sending;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { failure, file, kind, part } = props.item;
  const refused = failure === 'invalidRequest';
  return (
    <Tile
      file={{ kind, seconds: file.seconds, url: file.uri }}
      detail={
        failure
          ? t('fileNotSent')
          : t('sendingFile', { percent: `${Math.round(part * 100)}` })
      }
      detailColor={failure ? colors.error : undefined}
    >
      {failure && !refused ? (
        <IconButton
          testID="retryFile"
          icon="refresh"
          accessibilityLabel={t('retry')}
          onPress={props.onRetry}
        />
      ) : null}
      <Remove onPress={props.onRemove} />
    </Tile>
  );
}

function Remove({ onPress }: { onPress: () => void }) {
  const { t } = useStrings();
  return (
    <IconButton
      testID="removeFile"
      icon="close"
      accessibilityLabel={t('removeFile')}
      onPress={onPress}
    />
  );
}

function Tile(props: {
  file: Shown;
  icon?: IconName;
  label?: string;
  detail?: string;
  detailColor?: string;
  onPress?: () => void;
  children: ReactNode;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { file, onPress } = props;
  const look = looks[file.kind];
  const [broken, setBroken] = useState(false);
  const detail =
    props.detail ?? (file.seconds ? formatLength(file.seconds) : null);
  return (
    <View style={[styles.tile, { borderColor: colors.outlineVariant }]}>
      <Pressable
        testID={`file-${file.kind}`}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={spoken(
          props.label ?? t(onPress ? look.open : look.name),
          detail
        )}
        disabled={!onPress}
        onPress={onPress}
        style={styles.main}
      >
        {file.kind === 'image' && file.url && !broken ? (
          <Image
            source={{ uri: file.url }}
            onError={() => setBroken(true)}
            style={styles.picture}
          />
        ) : (
          <View
            style={[styles.picture, { backgroundColor: colors.surfaceVariant }]}
          >
            <Icon
              source={props.icon ?? look.icon}
              size={28}
              color={colors.onSurfaceVariant}
            />
          </View>
        )}
        <View style={styles.words}>
          <Text variant="bodyLarge">{t(look.name)}</Text>
          {detail ? (
            <Text
              variant="bodyMedium"
              style={{ color: props.detailColor ?? colors.onSurfaceVariant }}
            >
              {detail}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {props.children}
    </View>
  );
}

function AudioTile(props: { file: Shown; url: string; remove: ReactNode }) {
  const { t } = useStrings();
  const player = useAudioPlayer(props.url);
  const { currentTime, didJustFinish, playing } = useAudioPlayerStatus(player);
  const total = props.file.seconds;
  const toggle = async () => {
    if (playing) return player.pause();
    await setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
    // At its end the player stays there.
    if (didJustFinish || (total && currentTime >= total - 0.5)) {
      await player.seekTo(0);
    }
    player.play();
  };
  return (
    <Tile
      file={props.file}
      icon={playing ? 'pause' : 'play-arrow'}
      label={t(playing ? 'pauseAudio' : 'playAudio')}
      detail={
        playing && total
          ? `${formatLength(currentTime)} / ${formatLength(total)}`
          : undefined
      }
      onPress={() => void toggle()}
    >
      {props.remove}
    </Tile>
  );
}

function Viewer(props: {
  kind: 'image' | 'video';
  url: string;
  onClose: () => void;
}) {
  const { t } = useStrings();
  const { top, right } = useSafeAreaInsets();
  return (
    <Modal
      visible
      animationType="fade"
      onRequestClose={props.onClose}
      supportedOrientations={['portrait', 'landscape']}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View style={styles.viewer}>
        {props.kind === 'image' ? (
          <Image
            testID="fileImage"
            source={{ uri: props.url }}
            resizeMode="contain"
            accessibilityLabel={t('image')}
            style={styles.fill}
          />
        ) : (
          <View style={styles.video}>
            <MessageFile kind="video" url={props.url} ratio={3 / 4} />
          </View>
        )}
        <IconButton
          testID="closeFile"
          icon="close"
          accessibilityLabel={t('close')}
          iconColor="#ffffff"
          containerColor="#000000b3"
          size={28}
          onPress={props.onClose}
          style={[styles.close, { top: top + 8, right: right + 8 }]}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  picture: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flex: 1, paddingVertical: 8 },
  viewer: { flex: 1, backgroundColor: '#000000' },
  video: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  close: { position: 'absolute' },
});
