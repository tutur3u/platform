import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { UpskiiPicker } from '../../src/features/call/tools/upskii/upskii-picker';
import { upskiiContentKey } from '../../src/features/call/tools/upskii/use-upskii-content';

const base = 'https://app.upskii.com/classes';
const at = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString();
const entry = (
  id: string,
  title: string,
  kind: 'class' | 'lesson' | 'assessment',
  extra: Record<string, unknown> = {}
) => ({
  id,
  title,
  kind,
  url: `${base}/${id}`,
  updatedAt: null as string | null,
  classId: kind === 'class' ? null : 'ec1',
  ...extra,
});

/**
 * The classes the before screenshot lists. `rich=1` adds the optional
 * descriptive fields the content route does not send yet.
 */
function classes(rich: boolean) {
  const more = (fields: Record<string, unknown>) => (rich ? fields : {});
  return [
    entry('ai101', 'AI-native teaching 101', 'class', {
      updatedAt: at(2),
      ...more({ subject: 'Pedagogy', progress: 62 }),
    }),
    entry('math9a', 'Toán học lớp 9A', 'class', {
      updatedAt: at(1),
      ...more({ subject: 'Toán', grade: '9', progress: 35 }),
    }),
    entry('ec1', 'Engineering Computing 1', 'class', {
      updatedAt: at(4),
      ...more({ subject: 'Engineering', progress: 80 }),
    }),
    entry('water', 'Khám Phá Vòng Tuần Hoàn Của Nước', 'class', {
      updatedAt: at(21),
      ...more({ subject: 'Khoa học', grade: '6' }),
    }),
    entry('van8', 'Ngữ văn Lớp 8', 'class', {
      updatedAt: at(9),
      ...more({ subject: 'Ngữ văn', grade: '8', progress: 12 }),
    }),
    entry('5a14', '5A14', 'class', { updatedAt: at(40) }),
    entry('personal', 'Không gian riêng', 'class', { updatedAt: at(0.1) }),
  ];
}

function lessons(rich: boolean) {
  const chapter = (id: string, title: string) =>
    rich ? { module: { id, title } } : {};
  return [
    entry('l1', 'Week 1: Problem solving', 'lesson', {
      updatedAt: at(6),
      ...chapter('c1', 'Chapter 1 · Foundations'),
      ...(rich ? { published: true } : {}),
    }),
    entry('l2', 'Week 2: Variables and types', 'lesson', {
      updatedAt: at(3),
      ...chapter('c1', 'Chapter 1 · Foundations'),
      ...(rich ? { published: true } : {}),
    }),
    entry('l3', 'Week 3: Loops', 'lesson', {
      updatedAt: at(1),
      ...chapter('c2', 'Chapter 2 · Control flow'),
      ...(rich ? { published: false } : {}),
    }),
  ];
}

function assessments(rich: boolean) {
  return [
    entry('a1', 'Week 1 practice', 'assessment', {
      updatedAt: at(5),
      ...(rich
        ? { assessmentType: 'quiz', dueAt: at(-5), status: 'open' }
        : {}),
    }),
    entry('a2', 'Midterm', 'assessment', {
      updatedAt: at(2),
      ...(rich
        ? { assessmentType: 'exam', dueAt: at(-30), status: 'upcoming' }
        : {}),
    }),
  ];
}

const page = (items: unknown[]) => ({
  pages: [{ items, nextCursor: null }],
  pageParams: [null],
});

export function UpskiiBrowserScene({
  view,
  rich,
  width,
}: {
  view: string | null;
  rich: boolean;
  width: 'panel' | 'stage';
}) {
  const client = useQueryClient();
  useState(() => {
    const seed = (key: readonly unknown[], data: unknown) => {
      client.setQueryDefaults(key as unknown[], {
        staleTime: Infinity,
        refetchOnWindowFocus: false,
      });
      client.setQueryData(key, data);
    };
    // `loading` holds the class request open; `unlinked` lets it reach the
    // fixture server, whose 404 is the not-linked refusal.
    if (view === 'loading')
      globalThis.fetch = () => new Promise<Response>(() => undefined);
    else if (view !== 'unlinked')
      seed(
        upskiiContentKey('classes', null),
        page(view === 'empty' ? [] : classes(rich))
      );
    seed(upskiiContentKey('lessons', 'ec1'), page(lessons(rich)));
    seed(upskiiContentKey('assessments', 'ec1'), page(assessments(rich)));
  });
  return (
    <main
      className={
        width === 'panel' ? 'mx-auto w-[380px] p-4' : 'mx-auto max-w-6xl p-6'
      }
    >
      <div className="@container flex flex-col gap-3 rounded-2xl border bg-background p-4">
        <UpskiiPicker busy={false} onPresent={() => undefined} />
      </div>
    </main>
  );
}
