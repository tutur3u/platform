import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, HelperText, Text, TextInput } from 'react-native-paper';
import { isClosed, type Question } from '../../data/class-day';
import {
  type FileAsk,
  type FileKind,
  fileKinds,
  fileRules,
  isReturned,
  noAnswer,
  type refusalOf,
  TEXT_LIMIT,
} from '../../data/hand-in';
import { useStrings } from '../../l10n/context';
import type { StringKey, Translate } from '../../l10n/strings';
import {
  choosePdfs,
  choosePhotos,
  chooseVideos,
  type Picked,
  takePhoto,
  takeVideo,
} from '../../media/pick';
import type { HomeworkWork, WorkState } from '../../state/homework-work';
import type { IconName } from '../icon';
import { MarkStatus, scoreOf } from '../reports/parts';
import { useBrandTheme } from '../theme';
import { FileTile, SendingTile } from './file-tile';
import { Recorder } from './recorder';

/** The fields of one question, as many as its teacher asked for. */
export function QuestionAnswer(props: {
  number: number;
  question: Question;
  work: HomeworkWork;
  state: WorkState;
  /** The highest mark, when the question has one. */
  maxScore: string | null | undefined;
}) {
  const { t } = useStrings();
  const { question, state, work } = props;
  const { handIn, id } = question;
  if (!handIn) return null;
  const closed = isClosed(work.day, id);
  const { text } = handIn;
  const answer = state.answers[id] ?? noAnswer;
  return (
    <View testID={`answer-${props.number}`} style={styles.question}>
      <Text variant="titleMedium">
        {t('question', { number: `${props.number}` })}
      </Text>
      <Marked {...props} />
      {closed ? <Closed {...props} /> : null}
      {fileKinds.map((kind) => {
        if (closed) return null;
        const ask = handIn.files[kind];
        return ask ? (
          <Files
            key={kind}
            kind={kind}
            ask={ask}
            question={question}
            state={state}
            work={work}
          />
        ) : null;
      })}
      {text && !closed ? (
        <TextInput
          testID={`text-${props.number}`}
          mode="outlined"
          multiline
          // The phone's language is rarely that of the homework.
          autoCorrect={false}
          spellCheck={false}
          label={t(text.required ? 'writtenAnswer' : 'writtenAnswerOptional')}
          maxLength={TEXT_LIMIT}
          value={answer.text}
          editable={!state.handingIn}
          onChangeText={(value) => work.write(id, value)}
          style={styles.text}
        />
      ) : null}
    </View>
  );
}

/** The teacher's words; once it is done again, only as a reminder. */
function Marked(props: {
  question: Question;
  work: HomeworkWork;
  state: WorkState;
  maxScore: string | null | undefined;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { day } = props.work;
  const mark = day.marks[props.question.id];
  if (!mark) return null;
  const { submittedAt } = props.state;
  const counts =
    mark.passed || isReturned({ returnedAt: day.returnedAt, submittedAt });
  const score = scoreOf(mark, props.maxScore);
  if (!counts && !mark.comment) return null;
  return (
    <View style={styles.part}>
      {counts ? (
        <View style={styles.marked}>
          <MarkStatus mark={mark} />
          {score ? (
            <Text
              variant="titleMedium"
              style={[styles.score, { color: colors.primary }]}
            >
              {`${t('mark')}: ${score}`}
            </Text>
          ) : null}
        </View>
      ) : null}
      {mark.comment ? (
        <Text variant="bodyLarge">
          {t(counts ? 'markComment' : 'lastComment', { comment: mark.comment })}
        </Text>
      ) : null}
    </View>
  );
}

/** An answer that passed, which can only be read. */
function Closed({ question, state }: { question: Question; state: WorkState }) {
  const { files, text } = state.answers[question.id] ?? noAnswer;
  return (
    <>
      {files.map((id) => {
        const file = state.files.get(id);
        return file ? <FileTile key={id} file={file} /> : null;
      })}
      {text ? <Text variant="bodyLarge">{text}</Text> : null}
    </>
  );
}

const typeNames: Record<string, string> = {
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
  'audio/mp4': 'M4A',
  'application/pdf': 'PDF',
};
const namesOf = ({ types }: FileAsk) =>
  types.map((type) => typeNames[type]).join(', ');

/** `Photos: 1 to 3 · only PNG`. */
function describe(kind: FileKind, ask: FileAsk, t: Translate): string {
  const { max, min, minutes, types } = ask;
  const count =
    min === 0
      ? t('upTo', { max: `${max}` })
      : min === max
        ? `${max}`
        : t('range', { min: `${min}`, max: `${max}` });
  return [
    t(`${kind}Ask`, { count }),
    minutes && t('eachMinutes', { minutes: `${minutes}` }),
    types.length < fileRules[kind].types.length &&
      t('onlyTypes', { types: namesOf(ask) }),
  ]
    .filter(Boolean)
    .join(' · ');
}

type Way = {
  label: StringKey;
  icon: IconName;
  pick: (room: number, ask: FileAsk) => Promise<Picked>;
};
const secondsOf = ({ minutes }: FileAsk) => (minutes ?? 1) * 60;
const ways: Record<Exclude<FileKind, 'audio'>, Way[]> = {
  image: [
    { label: 'takePhoto', icon: 'photo-camera', pick: takePhoto },
    { label: 'choosePhotos', icon: 'photo-library', pick: choosePhotos },
  ],
  video: [
    {
      label: 'takeVideo',
      icon: 'videocam',
      pick: (_, ask) => takeVideo(ask),
    },
    { label: 'chooseVideos', icon: 'video-library', pick: chooseVideos },
  ],
  pdf: [{ label: 'choosePdf', icon: 'picture-as-pdf', pick: choosePdfs }],
};

function Files(props: {
  kind: FileKind;
  ask: FileAsk;
  question: Question;
  state: WorkState;
  work: HomeworkWork;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { ask, kind, question, state, work } = props;
  const [busy, setBusy] = useState<StringKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const held = (state.answers[question.id] ?? noAnswer).files.flatMap(
    (id) => state.files.get(id) ?? []
  );
  const files = held.filter((file) => file.kind === kind);
  const sending = state.sending.filter(
    (item) => item.itemId === question.id && item.kind === kind
  );
  const room = work.room(question, kind);

  const refusal = (reason: ReturnType<typeof refusalOf>) => {
    if (reason === 'type') return t('fileWrongType', { types: namesOf(ask) });
    if (reason === 'length') {
      return t('fileTooLong', { minutes: `${ask.minutes}` });
    }
    return reason === 'size'
      ? t('fileTooBig', {
          megabytes: `${fileRules[kind].bytes / 1024 / 1024}`,
        })
      : null;
  };
  const take = (picked: Picked) => {
    setBusy(null);
    if (picked === 'failed') return setProblem(t('fileFailed'));
    if (picked === 'off') {
      return setProblem(t(kind === 'audio' ? 'microphoneOff' : 'cameraOff'));
    }
    setProblem(refusal(work.add(question, kind, picked)));
  };
  const begin = (way: Way) => {
    setProblem(null);
    setBusy(way.label);
    void way.pick(room, ask).then(take);
  };

  return (
    <View style={styles.part}>
      <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
        {[
          describe(kind, ask, t),
          files.length > 0 && t('added', { count: `${files.length}` }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {files.map((file) => (
        <FileTile
          key={file.id}
          file={file}
          onRemove={() => work.remove(question.id, file.id)}
        />
      ))}
      {sending.map((item) => (
        <SendingTile
          key={item.id}
          item={item}
          onRetry={() => work.retry(item)}
          onRemove={() => work.remove(question.id, item.id)}
        />
      ))}
      {problem ? (
        <HelperText type="error" visible padding="none" role="alert">
          {problem}
        </HelperText>
      ) : null}
      {room === 0 || state.handingIn ? null : kind === 'audio' ? (
        busy ? (
          <Recorder
            maxSeconds={secondsOf(ask)}
            onEnd={(end) =>
              take(end === null ? [] : typeof end === 'string' ? end : [end])
            }
          />
        ) : (
          <View style={styles.ways}>
            <Button
              testID="recordAudio"
              mode="outlined"
              icon="mic"
              onPress={() => {
                setProblem(null);
                setBusy('recordAudio');
              }}
            >
              {t('recordAudio')}
            </Button>
          </View>
        )
      ) : (
        <View style={styles.ways}>
          {ways[kind].map((way) => (
            <Button
              key={way.label}
              testID={way.label}
              mode="outlined"
              icon={way.icon}
              loading={busy === way.label}
              disabled={busy !== null}
              onPress={() => begin(way)}
            >
              {t(busy === way.label ? 'preparingFile' : way.label)}
            </Button>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  question: { gap: 16 },
  part: { gap: 8 },
  ways: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  text: { minHeight: 112 },
  marked: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 16,
    rowGap: 4,
  },
  score: { fontVariant: ['tabular-nums'] },
});
