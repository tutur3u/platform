import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

const AUTOSAVE_DELAY_MS = 350;

/**
 * Saves changed availability one request at a time. After a failure it waits
 * for the next change or an explicit save. `timeblocks` must keep its identity
 * until it changes, and `onSave` must save the `timeblocks` of its own render.
 */
export function useAvailabilityAutosave({
  enabled,
  onSave,
  timeblocks,
}: {
  enabled: boolean;
  onSave: () => Promise<void>;
  timeblocks: Timeblock[];
}) {
  const [isSaving, setIsSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const isRunningRef = useRef(false);
  const latestRef = useRef({ onSave, timeblocks });

  useLayoutEffect(() => {
    latestRef.current = { onSave, timeblocks };
  }, [onSave, timeblocks]);

  useEffect(() => {
    setSaveFailed(false);
  }, [timeblocks]);

  const handleSave = useCallback(async () => {
    if (isRunningRef.current) return;
    isRunningRef.current = true;
    setIsSaving(true);
    setSaveFailed(false);

    const sent = latestRef.current;
    try {
      await sent.onSave();
    } catch (error) {
      console.error('Failed to save timeblocks:', error);
      // Times painted in the meantime are saved next.
      setSaveFailed(latestRef.current.timeblocks === sent.timeblocks);
    } finally {
      isRunningRef.current = false;
      setIsSaving(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled || isSaving || saveFailed) return;
    const timeout = window.setTimeout(() => {
      // A newer change restarts the delay.
      if (latestRef.current.timeblocks === timeblocks) void handleSave();
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [enabled, handleSave, isSaving, saveFailed, timeblocks]);

  return { handleSave, isSaving, saveFailed };
}
