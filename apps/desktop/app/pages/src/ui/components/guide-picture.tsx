import {
  ArrowRight, Bot, CircleHelp, Cloud, Download, FileText, Folder, KeyRound, Laptop, Link2, ListChecks, type LucideIcon,
  MessageSquareText, NotebookText, Search, UserRound,
} from '@tuturuuu/icons/lucide';
import type { ReactNode } from 'react';
import type { Picture, PictureIcon } from '../../guide/articles';
import type { Words } from '../../guide/text';
import { useI18n } from '../i18n';

const ICONS: Record<PictureIcon, LucideIcon> = {
  file: FileText, folder: Folder, record: NotebookText, person: UserRound, link: Link2, chat: MessageSquareText, computer: Laptop, cloud: Cloud,
  model: Bot, download: Download, key: KeyRound, search: Search, list: ListChecks, question: CircleHelp,
};

const WORDS = {
  here: { en: 'On this computer', vi: 'Trên máy này' },
  stays: { en: 'Always kept on this computer', vi: 'Luôn được lưu trên máy này' },
  sent: { en: 'Also sent when you ask a cloud model', vi: 'Cũng được gửi đi khi bạn hỏi mô hình đám mây' },
  graph: { en: 'Six records joined by lines. One of the lines is dashed.', vi: 'Sáu bản ghi nối với nhau bằng các đường. Một đường là nét đứt.' },
  linked: { en: 'Linked', vi: 'Đã liên kết' },
  suggested: { en: 'Suggested, waiting for you', vi: 'Gợi ý, đang chờ bạn' },
  first: { en: 'Added', vi: 'Được thêm' },
  edited: { en: 'Edited', vi: 'Được sửa' },
  now: { en: 'Now', vi: 'Hiện tại' },
  restore: { en: 'You can go back to any of these', vi: 'Có thể quay lại bất kỳ phiên bản nào' },
} satisfies Record<string, Words>;

/** Small pictures for the guide, drawn from the same shapes and colours as the app. */
export function GuidePicture({ picture }: { picture: Picture }) {
  if (picture.kind === 'flow') return <Flow {...picture} />;
  if (picture.kind === 'split') return <Split {...picture} />;
  return picture.kind === 'graph' ? <LinksPicture /> : <TimePicture />;
}

function Frame({ title, children }: { title?: string; children: ReactNode }) {
  return <figure className="rounded-xl border bg-muted/40 p-4">
    {title && <figcaption className="mb-3 flex items-center gap-1.5 font-medium text-muted-foreground text-xs"><Laptop className="size-3.5" aria-hidden="true" />{title}</figcaption>}
    {children}
  </figure>;
}

function Flow({ here, steps }: Extract<Picture, { kind: 'flow' }>) {
  const { language } = useI18n();
  return <Frame title={here ? WORDS.here[language] : undefined}>
    <ol className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
      {steps.map(({ icon, label }, index) => {
        const Icon = ICONS[icon];
        return <li key={label.en} className="flex min-w-0 flex-1 flex-col items-center gap-2 sm:flex-row">
          {index > 0 && <ArrowRight className="size-4 shrink-0 rotate-90 text-muted-foreground sm:rotate-0" aria-hidden="true" />}
          <span className="flex w-full min-w-0 flex-1 items-center gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-sm sm:h-full sm:flex-col sm:justify-center sm:text-center">
            <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />{label[language]}
          </span>
        </li>;
      })}
    </ol>
  </Frame>;
}

function Split({ stays, sent }: Extract<Picture, { kind: 'split' }>) {
  const { language } = useI18n();
  const sides = [{ Icon: Laptop, title: WORDS.stays, items: stays }, { Icon: Cloud, title: WORDS.sent, items: sent }];
  return <div className="grid gap-3 sm:grid-cols-2">
    {sides.map(({ Icon, title, items }) => <section key={title.en} className="rounded-xl border bg-muted/40 p-4">
      <h3 className="mb-2 flex items-center gap-2 font-semibold text-sm"><Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />{title[language]}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm marker:text-muted-foreground">{items.map((item) => <li key={item.en}>{item[language]}</li>)}</ul>
    </section>)}
  </div>;
}

const MARKS = [[60, 34, 7], [150, 58, 13], [92, 100, 7], [232, 30, 7], [262, 92, 9], [178, 112, 6]] as const;
const LINES = [[0, 1], [1, 2], [1, 3], [1, 5], [3, 4]] as const;

function LinksPicture() {
  const { language } = useI18n();
  return <Frame>
    <svg viewBox="0 0 320 130" role="img" aria-label={WORDS.graph[language]} className="mx-auto w-full max-w-sm">
      <g className="stroke-muted-foreground" strokeWidth="1.5">
        {LINES.map(([a, b]) => <line key={`${a}-${b}`} x1={MARKS[a][0]} y1={MARKS[a][1]} x2={MARKS[b][0]} y2={MARKS[b][1]} />)}
      </g>
      <line x1={MARKS[5][0]} y1={MARKS[5][1]} x2={MARKS[4][0]} y2={MARKS[4][1]} className="stroke-foreground" strokeWidth="1.75" strokeDasharray="2 5" strokeLinecap="round" />
      <g className="fill-primary">{MARKS.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}</g>
    </svg>
    <figcaption className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1 text-muted-foreground text-xs">
      <Legend label={WORDS.linked[language]} /><Legend dashed label={WORDS.suggested[language]} />
    </figcaption>
  </Frame>;
}

function Legend({ dashed, label }: { dashed?: boolean; label: string }) {
  return <span className="flex items-center gap-1.5">
    <svg viewBox="0 0 24 4" className="h-1 w-6 stroke-foreground" aria-hidden="true"><line x1="1" y1="2" x2="23" y2="2" strokeWidth="1.75" strokeDasharray={dashed ? '2 5' : undefined} strokeLinecap="round" /></svg>
    {label}
  </span>;
}

function TimePicture() {
  const { language } = useI18n();
  return <Frame>
    <ol className="relative grid grid-cols-3 text-center text-sm before:absolute before:inset-x-[16.6%] before:top-[7px] before:h-0.5 before:bg-border">
      {[WORDS.first, WORDS.edited, WORDS.now].map((word, index) => <li key={word.en} className="relative flex flex-col items-center gap-2">
        <span className={`size-4 rounded-full border-2 border-primary ${index === 2 ? 'bg-primary' : 'bg-card'}`} aria-hidden="true" />{word[language]}
      </li>)}
    </ol>
    <figcaption className="mt-3 text-center text-muted-foreground text-xs">{WORDS.restore[language]}</figcaption>
  </Frame>;
}
