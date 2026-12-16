'use client';
import {
  ClipboardCheck,
  Ellipsis,
  FileText,
  ListChecks,
  NotebookPen,
  Pencil,
  Plus,
  X,
} from '@tuturuuu/icons';
import type {
  MeetingDocumentKind,
  MeetingDocumentTab,
} from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { ActivityDropdownMenu } from '../stage-layout/activity-dropdown-menu';
import { MiraTabDot } from './document-mira-presence';

export const DOCUMENT_KIND_ICONS = {
  doc: FileText,
  notes: NotebookPen,
  rubric: ClipboardCheck,
  summary: ListChecks,
} as const;
const KINDS: MeetingDocumentKind[] = ['doc', 'notes', 'rubric', 'summary'];

export function useDocumentTabTitle() {
  const t = useTranslations('meet.collaboration');
  return (tab: Pick<MeetingDocumentTab, 'id' | 'kind' | 'title'>) =>
    tab.title ?? (tab.id === 'primary' ? t('document') : t(`kind_${tab.kind}`));
}

export function DocumentTabs({
  tabs,
  activeTabId,
  miraTabId,
  canCreate,
  canClose,
  readOnly = false,
  pending,
  actions,
  onSelect,
  onCreate,
  onRename,
  onClose,
}: {
  tabs: MeetingDocumentTab[];
  activeTabId: string;
  miraTabId?: string;
  canCreate: boolean;
  canClose: (tab: MeetingDocumentTab) => boolean;
  /** Hides create, rename and close for participants who only read. */
  readOnly?: boolean;
  pending: boolean;
  /** Header actions shown before New doc, outside the scrolling tab list. */
  actions?: ReactNode;
  onSelect: (tabId: string) => void;
  onCreate: (kind: MeetingDocumentKind) => void;
  onRename: (tabId: string, title: string | null) => void;
  onClose: (tabId: string) => void;
}) {
  const t = useTranslations('meet.collaboration');
  const title = useDocumentTabTitle();
  const [renaming, setRenaming] = useState<string | null>(null);
  const focusTab = (tabId: string) => {
    const element = document.getElementById(`meeting-document-tab-${tabId}`);
    element?.focus();
    element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const move = (
    event: KeyboardEvent,
    index: number,
    tab: MeetingDocumentTab
  ) => {
    if (event.key === 'F2' && !readOnly) {
      event.preventDefault();
      setRenaming(tab.id);
      return;
    }
    const target =
      event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    const next = tabs[target];
    if (!next) return;
    event.preventDefault();
    onSelect(next.id);
    focusTab(next.id);
  };
  const commit = (tab: MeetingDocumentTab, value: string) => {
    setRenaming(null);
    const trimmed = value.trim().slice(0, 80);
    if (trimmed !== title(tab)) onRename(tab.id, trimmed || null);
    focusTab(tab.id);
  };
  return (
    <div className="@container flex h-11 shrink-0 items-stretch gap-1 border-border border-b pr-2">
      <div
        role="tablist"
        aria-label={t('documents')}
        className="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto px-2 [scrollbar-width:none]"
      >
        {tabs.map((tab, index) => {
          const Icon = DOCUMENT_KIND_ICONS[tab.kind];
          const selected = tab.id === activeTabId;
          if (renaming === tab.id)
            return (
              <div key={tab.id} className="flex shrink-0 items-center">
                <Input
                  autoFocus
                  aria-label={t('rename_document')}
                  placeholder={t('placeholder_rename_document')}
                  defaultValue={title(tab)}
                  maxLength={80}
                  className="h-8 w-44"
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={(event) => commit(tab, event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter')
                      commit(tab, event.currentTarget.value);
                    if (event.key === 'Escape') {
                      setRenaming(null);
                      focusTab(tab.id);
                    }
                  }}
                />
              </div>
            );
          return (
            <div
              key={tab.id}
              className={cn(
                'relative flex shrink-0 items-center after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full',
                selected && 'after:bg-foreground'
              )}
            >
              <button
                id={`meeting-document-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                title={title(tab)}
                onClick={() => onSelect(tab.id)}
                onDoubleClick={readOnly ? undefined : () => setRenaming(tab.id)}
                onKeyDown={(event) => move(event, index, tab)}
                className={cn(
                  'flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2 font-medium text-muted-foreground text-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  selected && 'text-foreground'
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="max-w-32 truncate @lg:max-w-48">
                  {title(tab)}
                </span>
                {miraTabId === tab.id && <MiraTabDot />}
              </button>
              {selected && !readOnly && (
                <ActivityDropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground"
                      aria-label={t('document_actions', {
                        title: title(tab),
                      })}
                    >
                      <Ellipsis className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={() => setRenaming(tab.id)}>
                      <Pencil className="size-4" />
                      {t('rename_document')}
                      <DropdownMenuShortcut>F2</DropdownMenuShortcut>
                    </DropdownMenuItem>
                    {tab.id !== 'primary' && canClose(tab) && (
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={pending}
                        onSelect={() => onClose(tab.id)}
                      >
                        <X className="size-4" />
                        {t('close_document')}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </ActivityDropdownMenu>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-border border-l pl-2">
        {actions}
        {!readOnly && (
          <ActivityDropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2"
                disabled={!canCreate || pending}
                aria-label={t('new_document')}
                title={canCreate ? t('new_document') : t('document_limit')}
              >
                <Plus className="size-4" />
                <span className="sr-only @md:not-sr-only">
                  {t('new_document')}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {KINDS.map((kind) => {
                const Icon = DOCUMENT_KIND_ICONS[kind];
                return (
                  <DropdownMenuItem key={kind} onSelect={() => onCreate(kind)}>
                    <Icon className="size-4" />
                    {t(`kind_${kind}`)}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </ActivityDropdownMenu>
        )}
      </div>
    </div>
  );
}
