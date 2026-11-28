'use client';

import {
  Bold,
  Brackets,
  Code,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link,
  ListChecks,
  MessageSquareQuote,
  Sigma,
  Table,
  Workflow,
} from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import { Button } from '../button';
import { Separator } from '../separator';
import type { WikiEditorCommand } from './wiki-editor-commands';

const groups: { command: WikiEditorCommand; icon: typeof Bold }[][] = [
  [
    { command: 'h1', icon: Heading1 },
    { command: 'h2', icon: Heading2 },
    { command: 'h3', icon: Heading3 },
  ],
  [
    { command: 'bold', icon: Bold },
    { command: 'italic', icon: Italic },
    { command: 'code', icon: Code },
    { command: 'link', icon: Link },
  ],
  [
    { command: 'table', icon: Table },
    { command: 'task', icon: ListChecks },
    { command: 'callout', icon: MessageSquareQuote },
    { command: 'mermaid', icon: Workflow },
    { command: 'math', icon: Sigma },
  ],
];

export function WikiEditorToolbar({
  disabled,
  onCommand,
  onWikiLink,
  onImage,
}: {
  disabled?: boolean;
  onCommand: (command: WikiEditorCommand) => void;
  onWikiLink?: () => void;
  onImage?: () => void;
}) {
  const t = useTranslations('wiki.editor.toolbar');
  const tool = (
    key: string,
    label: string,
    Icon: typeof Bold,
    onClick: () => void
  ) => (
    <Button
      aria-label={label}
      className="size-8 shrink-0"
      disabled={disabled}
      key={key}
      onClick={onClick}
      onMouseDown={(event) => event.preventDefault()}
      size="icon"
      title={label}
      variant="ghost"
    >
      <Icon aria-hidden className="size-4" />
    </Button>
  );

  return (
    <div
      aria-label={t('label')}
      className="flex items-center gap-0.5 overflow-x-auto px-2 py-1"
      role="toolbar"
    >
      {groups.map((group, index) => (
        <Fragment key={group[0]?.command}>
          {index > 0 && (
            <Separator className="mx-1 h-5 shrink-0" orientation="vertical" />
          )}
          {group.map(({ command, icon }) =>
            tool(command, t(command), icon, () => onCommand(command))
          )}
        </Fragment>
      ))}
      {(onWikiLink || onImage) && (
        <Separator className="mx-1 h-5 shrink-0" orientation="vertical" />
      )}
      {onWikiLink && tool('wikilink', t('wikilink'), Brackets, onWikiLink)}
      {onImage && tool('image', t('image'), ImagePlus, onImage)}
    </div>
  );
}
