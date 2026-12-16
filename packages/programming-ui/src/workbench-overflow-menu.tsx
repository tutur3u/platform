'use client';
import { Ellipsis } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { type ReactNode, useRef, useState } from 'react';
import { FORMAT_SHORTCUT } from './format-shortcut';
import {
  MiraAskPanel,
  miraCanAsk,
  type WorkbenchMira,
} from './mira-code-presence';
import {
  useFormatBlockedReason,
  type WorkbenchFormat,
} from './workbench-format-button';
import type { WorkbenchAction } from './workbench-layout';
import type { WorkbenchPanel } from './workbench-meeting';

/**
 * Everything the meeting toolbar does not show at rest. An entry runs after
 * the menu has closed, so a panel or dialog it opens takes focus cleanly and
 * returns it to this button.
 */
export function WorkbenchOverflowMenu({
  title,
  suspended = false,
  format,
  mira,
  actions,
  panels = [],
  settings,
  hostActions,
}: {
  title: string;
  suspended?: boolean;
  format?: WorkbenchFormat;
  mira?: {
    mira: WorkbenchMira;
    editable: boolean;
    onAnalyze: (source: 'chat' | 'live', intent: 'explain' | 'fix') => void;
  };
  actions: WorkbenchAction[];
  panels?: readonly WorkbenchPanel[];
  /** Menu items the surface owns, such as text size. */
  settings?: ReactNode;
  hostActions: WorkbenchAction[];
}) {
  const t = useTranslations('programmingPlayground');
  const blocked = useFormatBlockedReason(format);
  const trigger = useRef<HTMLButtonElement>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const leftPanel = useRef(false);
  const [open, setOpen] = useState(false);
  const [panelId, setPanelId] = useState<string | null>(null);
  if (suspended && (open || panelId)) {
    setOpen(false);
    setPanelId(null);
  }
  const ask = mira?.mira.manage ? mira : undefined;
  const canAsk = !!ask && miraCanAsk(ask.mira, ask.editable);
  const askPanel: WorkbenchPanel | undefined = ask && {
    id: 'mira',
    label: t('miraReview'),
    content: (
      <MiraAskPanel
        disabled={!canAsk}
        onAnalyze={(source, intent) => {
          setPanelId(null);
          ask.onAnalyze(source, intent);
        }}
      />
    ),
  };
  const panel = [...(askPanel ? [askPanel] : []), ...panels].find(
    (item) => item.id === panelId
  );
  // A panel that went away, such as after losing admin, must not reopen by
  // itself if it comes back.
  if (panelId && !panel) setPanelId(null);
  const waiting = panels
    .filter((item) => item.count)
    .map((item) => `${item.label} ${item.count}`)
    .join(', ');
  const choose = (run: () => void) => () => {
    afterClose.current = run;
    setOpen(false);
  };
  const openPanel = (id: string) =>
    choose(() => {
      leftPanel.current = false;
      setPanelId(id);
    });
  const entries = (items: WorkbenchAction[]) =>
    items.map((action) => (
      <DropdownMenuItem
        key={action.id}
        disabled={action.disabled}
        variant={action.destructive ? 'destructive' : 'default'}
        onSelect={choose(action.onSelect)}
      >
        {action.label}
      </DropdownMenuItem>
    ));
  return (
    <Popover
      open={!!panel}
      onOpenChange={(value) => !value && setPanelId(null)}
    >
      <PopoverAnchor asChild>
        <span className="inline-flex shrink-0">
          <DropdownMenu
            open={open && !suspended}
            onOpenChange={(value) => {
              if (value) afterClose.current = null;
              setOpen(value);
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button
                ref={trigger}
                type="button"
                size="icon"
                variant="ghost"
                className="relative size-8"
                aria-label={waiting ? `${t('more')}: ${waiting}` : t('more')}
              >
                <Ellipsis className="size-4" />
                {waiting && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary"
                  />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-60"
              onCloseAutoFocus={(event) => {
                const run = afterClose.current;
                afterClose.current = null;
                // A suspended workbench is hidden, so it must not take focus.
                if (suspended) event.preventDefault();
                if (!run || suspended) return;
                event.preventDefault();
                trigger.current?.focus();
                run();
              }}
            >
              <DropdownMenuLabel variant="hint">
                <span className="block truncate">{title}</span>
              </DropdownMenuLabel>
              {format && (
                <DropdownMenuItem
                  disabled={!!blocked || format.pending}
                  onSelect={choose(format.onFormat)}
                >
                  <span className="min-w-0">
                    {t(format.pending ? 'formatting' : 'format')}
                    {blocked && (
                      <span className="block text-xs">{blocked}</span>
                    )}
                  </span>
                  {!blocked && (
                    <DropdownMenuShortcut>
                      {FORMAT_SHORTCUT}
                    </DropdownMenuShortcut>
                  )}
                </DropdownMenuItem>
              )}
              {entries(actions)}
              {askPanel && (
                <DropdownMenuItem
                  disabled={!canAsk}
                  onSelect={openPanel(askPanel.id)}
                >
                  {askPanel.label}
                </DropdownMenuItem>
              )}
              {(panels.length > 0 || settings) && <DropdownMenuSeparator />}
              {panels.map((item) => (
                <DropdownMenuItem key={item.id} onSelect={openPanel(item.id)}>
                  {item.label}
                  {!!item.count && (
                    <Badge variant="secondary" className="ml-auto">
                      {item.count}
                    </Badge>
                  )}
                </DropdownMenuItem>
              ))}
              {settings}
              {hostActions.length > 0 && <DropdownMenuSeparator />}
              {entries(hostActions)}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        aria-label={panel?.label}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] overflow-y-auto [--popover-padding:0.75rem]"
        onInteractOutside={() => {
          leftPanel.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Someone who clicked back into the code keeps their caret there.
          if (!leftPanel.current && !suspended) trigger.current?.focus();
        }}
      >
        <h3 className="pb-2 font-semibold text-sm">{panel?.label}</h3>
        {panel?.content}
      </PopoverContent>
    </Popover>
  );
}
