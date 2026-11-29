'use client';

import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type {
  SheetsFormulaSuggestionResult,
  SlidesDeckSuggestionResult,
} from '@tuturuuu/internal-api/office';

type Result = SheetsFormulaSuggestionResult | SlidesDeckSuggestionResult;

type Labels = {
  prompt: string;
  placeholder: string;
  generate: string;
  generating: string;
  failed: string;
  empty: string;
};

type Props = {
  labels: Labels;
} & (
  | {
      kind: 'slides_deck';
      suggest: (
        input: { kind: 'slides_deck'; input: { outline: string } },
        signal: AbortSignal
      ) => Promise<SlidesDeckSuggestionResult>;
    }
  | {
      kind: 'sheets_formula';
      suggest: (
        input: { kind: 'sheets_formula'; input: { prompt: string } },
        signal: AbortSignal
      ) => Promise<SheetsFormulaSuggestionResult>;
    }
);

type State =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'failed' }
  | { kind: 'ready'; result: Result };

function Suggestion({ children }: { children: ReactNode }) {
  return (
    <li className="space-y-2 rounded-md border border-border p-3">
      {children}
    </li>
  );
}

function Results({ result }: { result: Result }) {
  return (
    <ul className="space-y-2">
      {result.kind === 'slides_deck'
        ? result.candidates.map((candidate) => (
            <Suggestion key={candidate.id}>
              <p className="font-medium">{candidate.title}</p>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm">
                {candidate.markdown}
              </pre>
            </Suggestion>
          ))
        : result.candidates.map((candidate) => (
            <Suggestion key={candidate.id}>
              <code className="whitespace-pre-wrap break-words">
                {candidate.source}
              </code>
              <p className="text-muted-foreground text-sm">
                {candidate.explanation}
              </p>
            </Suggestion>
          ))}
    </ul>
  );
}

export function OfficeAssistPanel(props: Props) {
  const { kind, labels } = props;
  const fieldId = useId();
  const [prompt, setPrompt] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = prompt.trim();
    if (!text || active.current) return;

    const controller = new AbortController();
    active.current = controller;
    setState({ kind: 'pending' });

    try {
      const result =
        props.kind === 'slides_deck'
          ? await props.suggest(
              { kind: 'slides_deck', input: { outline: text } },
              controller.signal
            )
          : await props.suggest(
              { kind: 'sheets_formula', input: { prompt: text } },
              controller.signal
            );
      if (!controller.signal.aborted) setState({ kind: 'ready', result });
    } catch {
      if (!controller.signal.aborted) setState({ kind: 'failed' });
    } finally {
      active.current = null;
    }
  }

  const pending = state.kind === 'pending';
  return (
    <form className="space-y-3" aria-busy={pending} onSubmit={submit}>
      <div className="space-y-2">
        <Label htmlFor={fieldId}>{labels.prompt}</Label>
        <Textarea
          id={fieldId}
          placeholder={labels.placeholder}
          maxLength={kind === 'slides_deck' ? 8000 : 2000}
          value={prompt}
          disabled={pending}
          required
          onChange={(event) => {
            setPrompt(event.target.value);
            setState({ kind: 'idle' });
          }}
        />
      </div>
      <Button type="submit" disabled={pending || !prompt.trim()}>
        {pending ? labels.generating : labels.generate}
      </Button>
      {state.kind === 'failed' && <p role="alert">{labels.failed}</p>}
      <div aria-live="polite">
        {state.kind === 'ready' &&
          (state.result.candidates.length > 0 ? (
            <Results result={state.result} />
          ) : (
            <p>{labels.empty}</p>
          ))}
      </div>
    </form>
  );
}
