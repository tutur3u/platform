import { Slider } from '@tuturuuu/ui/slider';
import { useEffect, useRef } from 'react';

/** The shared slider takes no name for its handle, so the handle gets one here. `onDone` hears where it was let go. */
export function NamedSlider({ max, step, value, label, text, disabled, onChange, onDone }: {
  max: number; step: number; value: number; label: string; text: string; disabled?: boolean; onChange: (value: number) => void; onDone: (value: number) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handle = frame.current?.querySelector('[role=slider]');
    handle?.setAttribute('aria-label', label);
    handle?.setAttribute('aria-valuetext', text);
  });
  return (
    <div ref={frame} className="min-w-12 flex-1">
      <Slider className="h-8" min={0} max={max} step={step} value={[value]} disabled={disabled}
        onValueChange={([next]) => { if (next !== undefined) onChange(next); }} onValueCommit={([next]) => { if (next !== undefined) onDone(next); }} />
    </div>
  );
}
