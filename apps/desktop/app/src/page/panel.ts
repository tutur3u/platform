import { watchDraft } from './draft.ts';
import type { EventFields } from '../main/this-mac/fields.ts';
import {
  ask,
  type EventRow,
  type ListRow,
  type Page,
  type TaskRow,
} from './api.ts';
import {
  dayOf,
  dueAt,
  fieldTime,
  fromFields,
  fromIso,
  hasDueTime,
  hasStartTime,
  isoDate,
} from './dates.ts';
import { button, choice, h, iconButton, onEnter } from './dom.ts';
import { MOST, Room } from './room.ts';
import { notSaved, Saver } from './saver.ts';
import { type Hue, HUES, hueOf } from './hue.ts';
import type { Text } from './text.ts';

/** What stands in an open task but is saved by itself. */
type Below = {
  root: HTMLElement;
  save(): Promise<boolean>;
  leave(): Promise<boolean>;
};

/** An entry open at the right side. In a small window it takes the page. */
export type Panel = {
  root: HTMLElement;
  /** The entry, or null for one that is not added yet. */
  id: string | null;
  focus(): void;
  inList?(id: string): boolean;
  /** Something is typed that would be lost now. */
  save(): Promise<boolean>;
  /** The same, but a person who saw the message may leave. */
  leave(): Promise<boolean>;
};

type Host = {
  page: Page;
  /** It was saved: the lists behind it must be drawn again. */
  saved(): void;
  close(): void;
  deleted(id: string, name: string): void;
};

export const PRIORITIES = ['critical', 'high', 'normal', 'low'] as const;
export const priorityOptions = (t: Text) => [
  ['', t.noPriority] as [string, string],
  ...PRIORITIES.map((one) => [one, t[one]] as [string, string]),
];

function frame(
  title: string,
  host: Host,
  body: (HTMLElement | null)[],
  foot: HTMLElement[]
): HTMLElement {
  return h(
    'aside',
    {
      class: 'entry',
      'aria-label': title,
      keydown: (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.isComposing) return;
        event.preventDefault();
        host.close();
      },
    },
    h(
      'div',
      { class: 'entry-head' },
      h('h2', null, title),
      iconButton(host.page.t.close, 'x', host.close)
    ),
    h('div', { class: 'entry-body' }, ...body),
    h('div', { class: 'entry-foot' }, ...foot)
  );
}

const labelled = (
  id: string,
  text: string,
  field: HTMLElement,
  message?: HTMLElement
) => h('div', null, h('label', { for: id }, text), field, message);

/** Looks after the length of one field. What is too long waits on the page. */
function roomFor(
  t: Text,
  most: number,
  saver: Saver | null,
  name: string,
  first: string,
  put: (value: string) => void
) {
  let revision = 0;
  const discard = () => {
    const edit = revision;
    void saver?.drop(
      name,
      () => edit === revision,
      (saved) => {
        const value = String(saved ?? first);
        put(value);
        room.fits(value);
      }
    );
  };
  const room = new Room(t, most, saver ? discard : undefined);
  return {
    message: room.message,
    fits(value: string): boolean {
      revision++;
      const fits = room.fits(value);
      saver?.hold(name, !fits);
      return fits;
    },
  };
}

/** One line that grows. Enter leaves the field instead of breaking the line. */
function titleField(
  value: string,
  placeholder: string,
  input: (value: string) => void,
  change: (field: HTMLTextAreaElement) => void
): HTMLTextAreaElement {
  const field = h('textarea', {
    class: 'field title',
    id: 'title',
    rows: 1,
    placeholder,
    value,
    input: () => {
      const line = field.value.replace(/\s*\n\s*/g, ' ');
      if (line !== field.value) field.value = line;
      input(field.value);
    },
    change: () => change(field),
    keydown: onEnter(() => field.blur()),
  });
  return field;
}

type Moment = { date: string; time: string };
/** Someone typing a date goes through others on the way. */
const TYPING_MS = 900;

/** A date with a time beside it. */
class When {
  readonly root: HTMLElement;
  readonly #date: HTMLInputElement;
  readonly #time: HTMLInputElement;
  readonly #line: HTMLElement;
  readonly #changed: (left: boolean) => void;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #known: Moment = { date: '', time: '' };

  constructor(
    t: Text,
    id: string,
    legend: string,
    /** `left`: the person is done here, so a half date may be put right. */
    changed: (left: boolean) => void
  ) {
    this.#changed = changed;
    const field = (type: 'date' | 'time', name: string) =>
      h('input', {
        class: 'field',
        type,
        id: `${id}-${type}`,
        'aria-label': `${legend}: ${name}`,
        ...(type === 'date' && { max: '9999-12-30' }),
        input: () => {
          clearTimeout(this.#timer);
          this.#timer = setTimeout(() => {
            if (this.isWhole) this.#changed(false);
          }, TYPING_MS);
        },
        blur: () => this.commit(),
        keydown: onEnter(() => this.commit()),
      });
    this.#date = field('date', t.date);
    this.#time = field('time', t.time);
    this.#line = h('div', { class: 'when' }, this.#date, this.#time);
    this.root = h('fieldset', null, h('legend', null, legend), this.#line);
  }
  /** Not while only a part of the date or the time is there. */
  get isWhole(): boolean {
    return (
      !this.#date.validity.badInput &&
      !this.#time.validity.badInput &&
      !/^0/.test(this.#date.value)
    );
  }
  get value(): Moment {
    return { date: this.#date.value, time: this.#time.value };
  }
  set value({ date, time }: Moment) {
    // Writing the same value again would move the cursor in the field.
    if (this.#date.value !== date || !this.isWhole) this.#date.value = date;
    if (this.#time.value !== time || !this.isWhole) this.#time.value = time;
    this.#known = this.value;
  }
  /** Whether the person wrote something else since the last look. */
  isNew(): boolean {
    const { date, time } = this.#known;
    this.#known = this.value;
    return date !== this.#known.date || time !== this.#known.time;
  }
  set wholeDay(on: boolean) {
    this.#line.classList.toggle('whole-day', on);
    this.#time.hidden = on;
  }
  commit(): void {
    clearTimeout(this.#timer);
    this.#changed(true);
  }
}

const NOTHING: Moment = { date: '', time: '' };

export function taskPanel(
  host: Host,
  task: TaskRow,
  lists: ListRow[],
  below?: Below
): Panel {
  const { t } = host.page;
  let { name } = task;
  let currentList = task.list;
  const saver = new Saver({
    t,
    kind: 'task',
    id: task.id,
    text: () => `${title.value}\n\n${text.value}`.trim(),
    saved: host.saved,
  });
  const title = titleField(
    name,
    t.taskHint,
    (value) => {
      titleRoom.fits(value);
      if (value.trim()) saver.later({ name: value });
    },
    (field) => {
      // A task needs a name, so an empty field gets the last one back.
      if (!field.value.trim()) field.value = name;
      if (titleRoom.fits(field.value)) name = field.value;
      saver.now({ name: field.value });
    }
  );
  const titleRoom = roomFor(t, MOST.taskName, saver, 'name', name, (value) => {
    title.value = value;
    name = value;
  });
  const text = h('textarea', {
    class: 'field',
    id: 'text',
    placeholder: t.descriptionHint,
    value: task.description,
    input: () => {
      textRoom.fits(text.value);
      saver.later({ description: text.value });
    },
    change: () => saver.now({ description: text.value }),
  });
  const textRoom = roomFor(
    t,
    MOST.taskDescription,
    saver,
    'description',
    task.description,
    (value) => {
      text.value = value;
    }
  );
  const moment = (at: number | null, hasTime: boolean): Moment =>
    at === null
      ? NOTHING
      : {
          date: isoDate(new Date(at)),
          time: hasTime ? fieldTime(new Date(at)) : '',
        };
  const startOf = (at: number | null) =>
    moment(at, at !== null && hasStartTime(at));
  const dueOf = (at: number | null) =>
    moment(at, at !== null && hasDueTime(at));
  const start = new When(t, 'start', t.start, () => {
    const { date, time } = start.value;
    const at = fromFields(date, time)?.getTime() ?? null;
    if (!start.isWhole) start.value = startOf(task.start);
    else if (start.isNew() && at !== task.start) {
      task.start = at;
      saver.now({ start: at });
    }
  });
  start.value = startOf(task.start);
  const due = new When(t, 'due', t.due, () => {
    const { date, time } = due.value;
    const at = dueAt(date, time);
    if (!due.isWhole) due.value = dueOf(task.end);
    // In another time zone, the fields can't say when a whole day ends.
    else if (due.isNew() && at !== task.end) {
      task.end = at;
      saver.now({ end: at });
    }
  });
  due.value = dueOf(task.end);
  const commit = () => {
    start.commit();
    due.commit();
  };
  const root = frame(
    t.task,
    host,
    [
      saver.message,
      labelled('title', t.title, title, titleRoom.message),
      labelled('text', t.description, text, textRoom.message),
      below?.root ?? null,
      h(
        'div',
        { class: 'two' },
        labelled(
          'list',
          t.list,
          choice(
            lists.map((list) => [list.id, list.name]),
            task.list,
            (list) => {
              currentList = list;
              saver.now({ list });
            },
            { id: 'list' }
          )
        ),
        labelled(
          'priority',
          t.priority,
          choice(
            priorityOptions(t),
            task.priority ?? '',
            (priority) => saver.now({ priority: priority || null }),
            { id: 'priority' }
          )
        )
      ),
      start.root,
      due.root,
    ],
    [
      saver.status,
      button(t.delete, () => host.deleted(task.id, name), {
        kind: 'plain danger',
        name: 'trash',
      }),
    ]
  );
  const save = () => {
    commit();
    return saver.save();
  };
  return {
    root,
    id: task.id,
    inList: (id) => currentList === id,
    focus: () => title.focus(),
    save: async () => {
      const saved = await save();
      return ((await below?.save()) ?? true) && saved;
    },
    leave: async () =>
      (await saver.leave(save)) && ((await below?.leave()) ?? true),
  };
}

/** Everything about an event but its long text. The calendar shows it. */
export type Draft = EventFields;
const HOUR = 3_600_000;

export function newDraft(start: Date): Draft {
  return {
    title: '',
    description: '',
    colour: 'BLUE',
    location: '',
    first: null,
    last: null,
    start: start.getTime(),
    end: start.getTime() + HOUR,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export function eventPanel(
  host: Host & {
    /** A new event: the calendar shows it while it is being written. */
    drafted(draft: Draft): void;
    cancelled(): void;
    added(id: string): void;
  },
  event: EventRow | null,
  given: Draft
): Panel {
  const { t } = host.page;
  const fields: Draft = { ...given };
  let revision = 0;
  const saver =
    event &&
    new Saver({
      t,
      kind: 'event',
      id: event.id,
      text: () => copied(),
      saved: host.saved,
    });
  const copied = () =>
    [title.value, place.value, text.value].filter(Boolean).join('\n\n');
  const change = (changed: Partial<Draft>, typing = false) => {
    revision++;
    Object.assign(fields, changed);
    if (typing) saver?.later(changed);
    else saver?.now(changed);
    if (!saver) host.drafted(fields);
  };

  /** For one of the three texts: what is too long stays here, unsaved. */
  const room = (
    name: 'title' | 'location' | 'description',
    most: number,
    field: () => HTMLInputElement | HTMLTextAreaElement
  ) =>
    roomFor(t, most, saver, name, given[name], (value) => {
      field().value = value;
      fields[name] = value;
    });
  const titleRoom = room('title', MOST.eventTitle, () => title);
  const placeRoom = room('location', MOST.location, () => place);
  const textRoom = room('description', MOST.eventDescription, () => text);

  const title = titleField(
    fields.title,
    t.eventHint,
    (value) => {
      titleRoom.fits(value);
      change({ title: value }, true);
    },
    (field) => change({ title: field.value })
  );
  const place = h('input', {
    class: 'field',
    type: 'text',
    id: 'where',
    placeholder: t.locationHint,
    value: fields.location,
    input: () => {
      placeRoom.fits(place.value);
      change({ location: place.value }, true);
    },
    change: () => change({ location: place.value }),
  });
  const text = h('textarea', {
    class: 'field',
    id: 'text',
    placeholder: t.descriptionHint,
    value: fields.description,
    input: () => {
      textRoom.fits(text.value);
      change({ description: text.value }, true);
    },
    change: () => change({ description: text.value }),
  });

  /** What the fields show for the times that count now. */
  const showTimes = () => {
    const whole = fields.first !== null;
    const moment = (at: Date): Moment => ({
      date: isoDate(at),
      time: fieldTime(at),
    });
    if (whole) {
      start.value = { date: String(fields.first), time: start.value.time };
      end.value = { date: String(fields.last), time: end.value.time };
    } else {
      start.value = moment(new Date(fields.start ?? 0));
      end.value = moment(new Date(fields.end ?? 0));
    }
    start.wholeDay = whole;
    end.wholeDay = whole;
  };
  const setTimes = (times: Partial<Draft>) => {
    const changed = Object.entries(times).some(
      ([name, value]) => fields[name as keyof Draft] !== value
    );
    if (changed) {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      change({ ...times, zone: timeZone });
    }
    showTimes();
  };
  /** The end moves along with the start, so the event stays as long as it is. */
  const readTimes = (moved: When, left: boolean) => {
    if (!start.isWhole || !end.isWhole) {
      if (left) showTimes();
      return;
    }
    if (fields.first !== null) {
      let [first, last] = [start.value.date, end.value.date];
      if (!fromFields(first, '') || !fromFields(last, '')) return showTimes();
      const length = Math.round(
        (fromIso(String(fields.last)).getTime() -
          fromIso(String(fields.first)).getTime()) /
          (24 * HOUR)
      );
      if (moved === start) last = isoDate(dayOf(fromIso(first), length));
      else if (last < first) first = last;
      return setTimes({ first, last });
    }
    const [from, to] = [start.value, end.value].map(({ date, time }) =>
      time ? fromFields(date, time)?.getTime() : undefined
    );
    if (from === undefined || to === undefined) return showTimes();
    const length = Number(fields.end) - Number(fields.start);
    if (moved === start) return setTimes({ start: from, end: from + length });
    if (to > from) return setTimes({ start: from, end: to });
    // Only the time is earlier: it ends on the next day.
    const next = dayOf(new Date(to), 1);
    next.setHours(new Date(to).getHours(), new Date(to).getMinutes());
    if (start.value.date === end.value.date && next.getTime() > from)
      return setTimes({ start: from, end: next.getTime() });
    setTimes({ start: to - length, end: to });
  };
  const start: When = new When(t, 'start', t.start, (left) =>
    readTimes(start, left)
  );
  const end: When = new When(t, 'end', t.end, (left) => readTimes(end, left));
  showTimes();

  const whole = h('input', {
    class: 'switch',
    type: 'checkbox',
    role: 'switch',
    id: 'whole',
    checked: fields.first !== null,
    change: () => {
      if (whole.checked) {
        const from = new Date(fields.start ?? 0);
        // An event until midnight does not take the day after it along.
        const to = new Date(Number(fields.end) - 1);
        setTimes({
          first: isoDate(from),
          last: isoDate(to),
          start: null,
          end: null,
        });
        return;
      }
      const morning = fromFields(String(fields.first), '09:00') ?? new Date();
      const last = fromFields(String(fields.last), '10:00') ?? morning;
      setTimes({
        first: null,
        last: null,
        start: morning.getTime(),
        end: last.getTime(),
      });
    },
  });
  const colours = h(
    'fieldset',
    null,
    h('legend', null, t.colour),
    h(
      'div',
      { class: 'colours' },
      ...HUES.map((hue) =>
        h('input', {
          type: 'radio',
          name: 'colour',
          class: `c-${hue}`,
          'aria-label': t[hue],
          checked: hue === hueOf(fields.colour),
          change: () =>
            change({ colour: hue.toUpperCase() as Draft['colour'] }),
        })
      )
    )
  );

  const message = saver?.message ?? h('div', { hidden: true });
  let adding = false;
  const add = async (): Promise<boolean> => {
    // A double click must not make two events.
    if (adding) return false;
    // The store would refuse all of it, so nothing is sent.
    const long = [
      { field: title, room: titleRoom },
      { field: place, room: placeRoom },
      { field: text, room: textRoom },
    ].find(({ field, room: its }) => !its.fits(field.value));
    if (long) {
      long.room.message.scrollIntoView({ block: 'nearest' });
      return false;
    }
    adding = true;
    const current = watchDraft(
      () => root,
      () => revision
    );
    root.inert = true;
    const answer = await ask('add', { kind: 'event', fields: { ...fields } });
    root.inert = false;
    adding = false;
    if (!current()) return false;
    if (answer.ok) {
      host.added((answer.value as EventRow).id);
      return true;
    }
    message.replaceChildren(notSaved(t, answer.why, copied, () => void add()));
    message.hidden = false;
    message.scrollIntoView({ block: 'nearest' });
    return false;
  };
  const foot =
    event && saver
      ? [
          saver.status,
          button(
            t.delete,
            () => host.deleted(event.id, fields.title || t.noTitle),
            { kind: 'plain danger', name: 'trash' }
          ),
        ]
      : [
          button(
            t.cancel,
            () => {
              if (!adding) host.cancelled();
            },
            { kind: 'plain' }
          ),
          button(t.addEvent, () => void add(), { kind: 'main' }),
        ];
  const root = frame(
    event ? t.event : t.newEvent,
    host,
    [
      message,
      labelled('title', t.title, title, titleRoom.message),
      h(
        'div',
        { class: 'line' },
        h('label', { for: 'whole' }, t.allDay),
        whole
      ),
      start.root,
      end.root,
      labelled('where', t.location, place, placeRoom.message),
      colours,
      labelled('text', t.description, text, textRoom.message),
    ],
    foot
  );
  // Someone who wrote something and goes elsewhere finds it in the calendar.
  // Only "Cancel" throws it away.
  const keep = async () => {
    if (adding) return false;
    start.commit();
    end.commit();
    if (saver) return saver.save();
    return copied() === '' || add();
  };
  return {
    root,
    id: event?.id ?? null,
    focus: () => title.focus(),
    save: keep,
    leave: () => saver?.leave(keep) ?? keep(),
  };
}
