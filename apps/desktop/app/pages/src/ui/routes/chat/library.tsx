import { lazy, Suspense } from 'react';
import { useI18n } from '../../i18n';
import { OwnStore } from './own-store';

/**
 * Pages of Lumen's data, which stand in Chat's own place: `/chat/graph`. Each
 * one is loaded when somebody opens it. A page that isn't in this list has no
 * link anywhere, and its address shows a new chat.
 */
const PARTS = {
  records: lazy(async () => ({
    default: (await import('../records')).RecordsPage,
  })),
  graph: lazy(async () => ({ default: (await import('../graph')).GraphPage })),
  memory: lazy(async () => ({
    default: (await import('../remembered')).MemoryPage,
  })),
} as const;
export type Part = keyof typeof PARTS;
export const PART_NAMES = Object.keys(PARTS) as Part[];

export const partAt = ([, part]: string[]): Part | undefined =>
  PART_NAMES.find((name) => name === part);

/** Chat and these pages, one beside the other. */
export function LibraryNav({ open }: { open?: Part }) {
  const { t } = useI18n();
  const link = (part: Part | undefined) => (
    <li key={part ?? ''}>
      <a
        href={part ? `#/chat/${part}` : '#/chat'}
        aria-current={part === open ? 'page' : undefined}
        className="block rounded-md px-2.5 py-1 text-muted-foreground text-sm hover:bg-accent hover:text-foreground focus-visible:outline-2 aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground"
      >
        {t(`chat.app.part.${part ?? 'chat'}`)}
      </a>
    </li>
  );
  return (
    <nav
      aria-label={t('chat.app.parts')}
      className="flex-none border-b px-3 py-1.5"
    >
      <ul className="flex flex-wrap gap-1">
        {link(undefined)}
        {PART_NAMES.map(link)}
      </ul>
    </nav>
  );
}

export function LibraryPart({ part }: { part: Part }) {
  const Shown = PARTS[part];
  return (
    <div
      data-lumen-part={part}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]"
    >
      <Suspense fallback={null}>
        <OwnStore>
          <Shown />
        </OwnStore>
      </Suspense>
    </div>
  );
}
