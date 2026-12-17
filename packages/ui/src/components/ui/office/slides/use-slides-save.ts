'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * Persists a deck's Markdown source. Injected by the caller so storage stays
 * outside these components; a rejected promise marks the save as failed.
 */
export interface SlidesSaveAdapter {
  save: (source: string) => Promise<void>;
}

/** One save state at a time; `unavailable` means no adapter was provided. */
export type SlidesSaveStatus =
  | { kind: 'unavailable' }
  | { kind: 'clean' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error' };

type SaveRequest = 'idle' | 'saving' | 'saved' | 'error';

export interface SlidesSaveController {
  status: SlidesSaveStatus;
  /** The source holds edits a save has not confirmed; false without an adapter. */
  unsaved: boolean;
  /** Saves the given source; ignored while a save runs or without an adapter. */
  save: (source: string) => Promise<void>;
}

/**
 * Tracks whether `source` differs from the last saved snapshot. Edits made
 * during a save stay dirty after it finishes; a failure stays visible until
 * the next attempt so it is not hidden by further typing.
 */
export function useSlidesSave(
  source: string,
  initialSource: string,
  adapter: SlidesSaveAdapter | undefined
): SlidesSaveController {
  const [savedSource, setSavedSource] = useState(initialSource);
  const [request, setRequest] = useState<SaveRequest>('idle');
  const running = useRef(false);

  const save = useCallback(
    async (snapshot: string) => {
      if (!adapter || running.current) return;
      running.current = true;
      setRequest('saving');
      try {
        await adapter.save(snapshot);
        setSavedSource(snapshot);
        setRequest('saved');
      } catch {
        setRequest('error');
      } finally {
        running.current = false;
      }
    },
    [adapter]
  );

  const unsaved =
    adapter !== undefined && (request === 'saving' || source !== savedSource);

  return { status: deriveStatus(), unsaved, save };

  function deriveStatus(): SlidesSaveStatus {
    if (!adapter) return { kind: 'unavailable' };
    if (request === 'saving') return { kind: 'saving' };
    if (request === 'error') return { kind: 'error' };
    if (source !== savedSource) return { kind: 'dirty' };
    return request === 'saved' ? { kind: 'saved' } : { kind: 'clean' };
  }
}
