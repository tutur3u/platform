'use client';

import { Sparkles, X } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { MiraDraftTarget } from '../lib/mira-draft-request';
import type { MiraSuggestion } from '../lib/proactive-mira';

type Action = { id: string; target: MiraDraftTarget; prompt: string };

/**
 * One contextual Mira card over the stage. Hosts and co-hosts get room
 * actions that prepare an @mira prompt for everyone; everyone else gets
 * personal actions in their own tutor chat. Nothing is sent until the
 * person sends the prepared prompt.
 */
export function MiraSuggestionCard({
  suggestion,
  manages,
  onAction,
  onDismiss,
}: {
  suggestion: MiraSuggestion;
  manages: boolean;
  onAction: (target: MiraDraftTarget, prompt: string) => void;
  onDismiss: () => void;
}) {
  const t = useTranslations('meet.call.miraSuggest');
  const term = suggestion.term ?? '';
  const room = (id: string): Action => ({
    id,
    target: 'room',
    prompt: t(`prompts.${id}`, { term }),
  });
  const own = (id: string): Action => ({
    id,
    target: 'private',
    prompt: t(`prompts.${id}`, { term }),
  });
  const actions: Action[] = manages
    ? {
        clarify: [room('clarify_room'), room('quiz_room'), own('ask_private')],
        quiz: [room('quiz_room'), room('clarify_room'), own('ask_private')],
        actions: [room('actions_room'), room('summary_room')],
        summarize: [room('summary_room'), room('actions_room')],
      }[suggestion.kind]
    : {
        clarify: [own('clarify_private'), own('ask_private')],
        quiz: [own('quiz_private'), own('clarify_private')],
        actions: [own('actions_private'), own('summary_private')],
        summarize: [own('summary_private'), own('ask_private')],
      }[suggestion.kind];
  return (
    <section
      aria-label={t('label')}
      data-testid="meet-mira-suggestion"
      data-kind={suggestion.kind}
      className="pointer-events-auto mx-auto w-full max-w-lg rounded-2xl border bg-card p-3 text-card-foreground shadow-md"
    >
      <div className="flex items-start gap-2">
        <Badge variant="secondary" className="shrink-0 gap-1">
          <Sparkles aria-hidden className="size-3" />
          {t('badge')}
        </Badge>
        <p className="min-w-0 flex-1 text-muted-foreground text-sm">
          {t(`reasons.${suggestion.kind}`, {
            term,
            count: suggestion.count,
          })}
        </p>
        <Button
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          aria-label={t('dismiss')}
          onClick={onDismiss}
        >
          <X className="size-4" />
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {actions.map((action, index) => (
          <Button
            key={action.id}
            size="sm"
            variant={index === 0 ? 'default' : 'outline'}
            className="rounded-full"
            onClick={() => onAction(action.target, action.prompt)}
          >
            {t(`actions.${action.id}`, { term })}
          </Button>
        ))}
      </div>
    </section>
  );
}
