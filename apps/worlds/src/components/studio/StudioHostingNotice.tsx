import { useId } from 'react';
import type { StudioCopy } from './surface-copy.ts';

/** Says where edits go: nothing publishes a world yet. */
export function StudioHostingNotice({ copy }: { copy: StudioCopy }) {
  const titleId = useId();

  return (
    <aside
      aria-labelledby={titleId}
      className="space-y-2 rounded-lg border border-info/30 bg-info/10 p-4"
    >
      <h2 id={titleId} className="font-semibold text-sm tracking-tight">
        {copy.hostingTitle}
      </h2>
      <p className="break-words text-sm">{copy.hostingBody}</p>
    </aside>
  );
}
