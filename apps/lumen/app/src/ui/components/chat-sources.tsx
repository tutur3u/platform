import { Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useState } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { useOneAtATime } from '../lib/one-at-a-time';
import { useShowOnGraph } from '../lib/show-on-graph';
import { CollectionIcon } from './collection-icon';
import type { Citation } from './markdown';

const SHOWN = 4;

/** The records an answer cites, with the numbers used in its text. The words it relied on show on hover and focus. */
export function ChatSources({ sources, citation, onOpen, onGrow }: {
  sources: AskSource[];
  citation: (index: number) => Citation | undefined;
  onOpen: (source: AskSource) => void;
  onGrow: () => void;
}) {
  const { t } = useI18n();
  const showOnGraph = useShowOnGraph();
  const [all, setAll] = useState(false);
  // One more chip takes no more room than the button that would hide it.
  const hidden = sources.length > SHOWN + 1 && !all ? sources.length - SHOWN : 0;
  return (
    <div className="chat-sources">
      <ol aria-label={t('chat.sources')}>
        {sources.slice(0, sources.length - hidden).map((source, index) => (
          <li key={source.id}><SourceChip source={source} number={index + 1} item={citation(index + 1)} onOpen={onOpen} /></li>
        ))}
      </ol>
      {sources.length > SHOWN + 1 && (
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 font-normal text-xs" aria-expanded={all} onClick={() => { onGrow(); setAll(!all); }}>
          {hidden ? t('conversation.moreSources', { n: hidden }) : t('conversation.showLess')}
        </Button>
      )}
      <Button type="button" size="icon" variant="ghost" className="size-7" aria-label={t('conversation.onGraph')} title={t('conversation.onGraph')} onClick={() => void showOnGraph(sources)}>
        <Waypoints aria-hidden="true" />
      </Button>
    </div>
  );
}

function SourceChip({ source, number, item, onOpen }: { source: AskSource; number: number; item?: Citation; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  return (
    <Tooltip delayDuration={180} {...useOneAtATime()}>
      <TooltipTrigger type="button" className="chat-source" aria-label={item?.label} onClick={() => onOpen(source)}
        onFocus={(event) => {
          // Focus handed back after a pointer closed the source should not open the preview again.
          if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
        }}>
        <span className="chat-source-number">{number}</span>
        <CollectionIcon collection={item?.collection} />
        <span className="truncate">{source.title || t('records.untitled')}</span>
      </TooltipTrigger>
      {item?.preview && <TooltipContent className="chat-preview-surface" collisionPadding={12} sideOffset={6}>{item.preview}</TooltipContent>}
    </Tooltip>
  );
}
