import { ArrowRight, Sparkles } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useId } from 'react';

export interface AskSuggestion {
  id: string;
  question: string;
}

export interface AskBoxLabels {
  /** Accessible name of the field. */
  input: string;
  placeholder: string;
  submit: string;
  /** Lead-in before the suggested questions, for example "Try:". */
  suggestions: string;
}

/** Ask-first input with suggested questions. Enter or the button asks. */
export function AskBox({
  value,
  suggestions,
  labels,
  pending = false,
  onValueChange,
  onAsk,
}: {
  value: string;
  suggestions: readonly AskSuggestion[];
  labels: AskBoxLabels;
  pending?: boolean;
  onValueChange: (value: string) => void;
  onAsk: (question: string) => void;
}) {
  const id = useId();
  const question = value.trim();
  return (
    <div className="flex flex-col gap-2">
      <form
        role="search"
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (question) onAsk(question);
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Sparkles
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <label htmlFor={id} className="sr-only">
            {labels.input}
          </label>
          <Input
            id={id}
            type="search"
            value={value}
            maxLength={500}
            placeholder={labels.placeholder}
            enterKeyHint="search"
            className="h-11"
            onChange={(event) => onValueChange(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="icon"
          aria-label={labels.submit}
          disabled={pending || question.length === 0}
          className="size-11"
        >
          <ArrowRight aria-hidden />
        </Button>
      </form>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-sm">
            {labels.suggestions}
          </span>
          {suggestions.map((suggestion) => (
            <Button
              key={suggestion.id}
              type="button"
              variant="secondary"
              size="xs"
              disabled={pending}
              onClick={() => {
                onValueChange(suggestion.question);
                onAsk(suggestion.question);
              }}
            >
              {suggestion.question}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
