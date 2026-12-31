import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { Habit, Kind } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { AmountField, type Typed, litresFrom, readLitres, readTyped, typedFrom } from './amount-field';
import { nameOf, nameToKeep, weekdays, wordsFor } from './amounts';
import { Choices, HabitDialog, Picks } from './dialog';
import type { Send } from './log-dialog';

const goals = { check: [], count: [1, 5, 10], time: [15, 30, 60], rating: [] } as const;
/** What one press adds to a new habit. */
const steps = { check: 1, count: 1, time: 5, rating: 1 } as const;
const days = [1, 2, 3, 4, 5, 6, 7];

/** Adds a habit, or changes the name and plan of one from today on. */
export function PlanDialog({
  habit,
  send,
  close,
  from,
}: {
  habit?: Habit;
  send: Send;
  close: () => void;
  from?: Element | null;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const [name, setName] = useState(habit ? nameOf(habit, language) : '');
  const [kind, setKind] = useState<Kind>(habit?.kind ?? 'check');
  const litres = habit?.id === 'water';
  const [typed, type] = useState<Typed>(
    litres ? litresFrom(habit.goal, language) : typedFrom(kind, habit?.goal ?? 1),
  );
  const [press, setPress] = useState<Typed>(typedFrom(kind, habit?.step ?? 1));
  const [rest, setRest] = useState(habit?.rest ?? []);
  const [weekly, setWeekly] = useState(habit?.weekly);
  const [problem, explain] = useState('');
  const [busy, wait] = useState(false);
  const counted = kind === 'count' || kind === 'time';
  const target = weekly ?? Math.max(1, Math.min(5, 7 - rest.length));

  const goal = !counted ? 1 : litres ? readLitres(typed) : readTyped(kind, typed);
  const step = counted ? readTyped(kind, press) : 1;
  const isRight = (value: number) => value >= 1 && value <= (kind === 'time' ? 1440 : 999999);

  async function save() {
    if (!name.trim()) return explain(t.badName);
    if (!isRight(goal) || !isRight(step))
      return explain(kind === 'time' ? t.badTime : litres && !isRight(goal) ? t.badLitres : t.badCount);
    if (rest.length > 6) return explain(t.badRest);
    const plan = { goal, step, rest, weekly };
    wait(true);
    const saved = await send(
      habit
        ? {
            type: 'edit',
            habit: habit.id,
            name: nameToKeep(habit, name),
            ...plan,
          }
        : { type: 'create', name, kind: kind === 'rating' ? 'check' : kind, ...plan },
    );
    wait(false);
    if (saved) close();
    else explain(t.error);
  }

  return (
    <HabitDialog
      title={habit ? t.edit : t.create}
      description={
        !habit
          ? t.createHint
          : habit.id === 'water' || habit.id === 'focus'
            ? `${t.editHint} ${t.homeName}`
            : t.editHint
      }
      close={close}
      submit={() => void save()}
      action={habit ? t.save : t.create}
      problem={problem}
      busy={busy}
      from={from}
    >
      <label className="grid gap-2">
        <span className="font-medium">{t.name}</span>
        <Input
          type="text"
          data-first=""
          autoComplete="off"
          maxLength={60}
          placeholder={t.example}
          aria-invalid={problem === t.badName || undefined}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            explain('');
          }}
        />
      </label>
      {!habit && (
        <Choices
          legend={t.kind}
          value={kind}
          onPick={(next) => {
            setKind(next);
            type(typedFrom(next, next === 'time' ? 30 : 1));
            setPress(typedFrom(next, steps[next]));
            explain('');
          }}
          options={(['check', 'count', 'time'] as const).map((value) => ({ value, label: t[value] }))}
        />
      )}
      {counted && (
        <>
          <AmountField
            habit={{ id: habit?.id ?? '', kind }}
            label={t.goal}
            typed={typed}
            litres={litres}
            invalid={!!problem && !isRight(goal)}
            onType={(next) => {
              type(next);
              explain('');
            }}
            presets={litres ? [1500, 2000, 2500] : habit ? [] : goals[kind]}
          />
          <AmountField
            habit={{ id: habit?.id ?? '', kind }}
            label={t.step}
            hint={t.stepHint}
            typed={press}
            invalid={!!problem && !isRight(step)}
            onType={(next) => {
              setPress(next);
              explain('');
            }}
            presets={litres ? [250, 350, 500] : []}
          />
        </>
      )}
      <Choices
        small
        legend={t.weekly}
        value={target}
        onPick={setWeekly}
        options={days.map((value) => ({ value, label: String(value) }))}
      />
      <Picks
        legend={t.rest}
        hint={t.restHint}
        picked={rest}
        onPick={(next) => {
          setRest(next);
          explain('');
        }}
        options={weekdays(language)}
      />
    </HabitDialog>
  );
}
