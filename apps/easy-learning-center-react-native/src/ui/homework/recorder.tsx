import {
  AudioQuality,
  IOSOutputFormat,
  type RecordingOptions,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Icon, Text } from 'react-native-paper';
import type { PickedFile } from '../../data/hand-in';
import { useStrings } from '../../l10n/context';
import { pickedFile } from '../../media/pick';
import { formatLength } from '../format';
import { useBrandTheme } from '../theme';

/** Clear speech, at about half a megabyte a minute. */
const speech: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 44_100,
  numberOfChannels: 1,
  bitRate: 64_000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.HIGH,
  },
  web: {},
};

export type RecordingEnd = PickedFile | 'off' | 'failed' | null;

/** Records from the moment it appears, until stopped or full. */
export function Recorder(props: {
  maxSeconds: number;
  /** Null when the parent discarded it. */
  onEnd: (end: RecordingEnd) => void;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const recorder = useAudioRecorder(speech);
  const [seconds, setSeconds] = useState<number | null>(null);
  const ended = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  // A locked phone would stop the recording.
  useKeepAwake();

  const quiet = () =>
    setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
  /** Closes at once, even while the phone is still opening the microphone. */
  const discard = () => {
    if (ended.current) return;
    ended.current = true;
    void Promise.resolve()
      .then(() => recorder.stop())
      .catch(() => undefined)
      .then(quiet);
    latest.current.onEnd(null);
  };
  const keep = async () => {
    if (ended.current) return;
    ended.current = true;
    let result: RecordingEnd = 'failed';
    try {
      const length = Math.round(recorder.currentTime);
      await recorder.stop();
      if (recorder.uri) {
        result = pickedFile(recorder.uri, 'audio/mp4', Math.max(1, length));
      }
    } catch {
      result = 'failed';
    }
    await quiet();
    latest.current.onEnd(result);
  };
  const finish = useRef(keep);
  finish.current = keep;

  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const fail = (end: 'off' | 'failed') => {
      if (gone || ended.current) return;
      ended.current = true;
      latest.current.onEnd(end);
    };
    const start = async () => {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted) return fail('off');
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();
      if (gone) return;
      recorder.record();
      setSeconds(0);
      timer = setInterval(() => {
        // A call that comes in stops it; what was said until then is kept.
        if (
          !recorder.isRecording ||
          recorder.currentTime >= latest.current.maxSeconds
        ) {
          clearInterval(timer);
          void finish.current();
        } else {
          setSeconds(recorder.currentTime);
        }
      }, 500);
    };
    start().catch(() => fail('failed'));
    return () => {
      gone = true;
      clearInterval(timer);
      if (!ended.current) {
        void setAudioModeAsync({ allowsRecording: false }).catch(
          () => undefined
        );
      }
    };
  }, [recorder]);

  return (
    <View
      testID="recorder"
      style={[styles.box, { borderColor: colors.outlineVariant }]}
    >
      <View style={styles.line}>
        <Icon source="mic" size={24} color={colors.error} />
        <Text variant="bodyLarge" style={styles.time}>
          {seconds === null
            ? t('preparingFile')
            : t('recording', { time: formatLength(seconds) })}
        </Text>
      </View>
      <View style={styles.line}>
        <Button
          testID="stopRecording"
          mode="contained"
          disabled={seconds === null}
          onPress={() => void keep()}
        >
          {t('stopRecording')}
        </Button>
        <Button testID="cancelRecording" onPress={discard}>
          {t('cancelRecording')}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 12, padding: 12, borderWidth: 1, borderRadius: 8 },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  time: { fontVariant: ['tabular-nums'] },
});
