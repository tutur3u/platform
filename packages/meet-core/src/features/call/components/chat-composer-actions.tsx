'use client';

import {
  CircleCheck,
  FileText,
  ListTodo,
  Paperclip,
  Plus,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Separator } from '@tuturuuu/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';

export const askMiraActions = ['summarize', 'decisions', 'actions'] as const;
export type AskMiraAction = (typeof askMiraActions)[number];

const miraIcons = {
  summarize: FileText,
  decisions: CircleCheck,
  actions: ListTodo,
} as const;

const rowClass = 'w-full justify-start pointer-coarse:h-11';

/**
 * The room chat composer's one Plus button. It gathers what can be added to a
 * message: files, and Mira's quick questions. A quick question writes its
 * prompt into an empty composer for the person to send, so those rows wait
 * while the composer holds a draft.
 */
export function ChatComposerActions({
  className,
  disabled,
  draftEmpty,
  onAttach,
  onAskMira,
}: {
  className?: string;
  disabled?: boolean;
  draftEmpty: boolean;
  onAttach: () => void;
  onAskMira: (action: AskMiraAction) => void;
}) {
  const t = useTranslations('meet.call');
  const [open, setOpen] = useState(false);
  // A chosen row moves focus itself (to the composer or the file picker), so
  // the trigger only takes focus back when the menu is dismissed.
  const chose = useRef(false);
  const choose = (run: () => void) => {
    chose.current = true;
    setOpen(false);
    run();
  };
  const miraLabelId = useId();
  const label = t('composer_actions');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              shape="pill"
              disabled={disabled}
              aria-label={label}
              className={cn(
                'size-9 shrink-0 self-end pointer-coarse:size-11',
                className
              )}
            >
              <Plus
                aria-hidden="true"
                className="size-4 transition-transform duration-150 motion-reduce:transition-none [[data-state=open]>&]:rotate-45"
              />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        side="top"
        collisionPadding={12}
        className="w-56 p-1"
        onCloseAutoFocus={(event) => {
          if (chose.current) event.preventDefault();
          chose.current = false;
        }}
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={rowClass}
          onClick={() => choose(onAttach)}
        >
          <Paperclip aria-hidden className="size-4 text-muted-foreground" />
          {t('attach_files')}
        </Button>
        <Separator className="my-1" />
        <div role="group" aria-labelledby={miraLabelId}>
          <p
            id={miraLabelId}
            className="px-2 pt-1 pb-1 font-medium text-muted-foreground text-xs"
          >
            {t('ask_mira')}
          </p>
          {askMiraActions.map((action) => {
            const Icon = miraIcons[action];
            return (
              <Button
                key={action}
                type="button"
                variant="ghost"
                size="sm"
                disabled={!draftEmpty}
                className={rowClass}
                onClick={() => choose(() => onAskMira(action))}
              >
                <Icon aria-hidden className="size-4 text-muted-foreground" />
                {t(`ask_${action}`)}
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
