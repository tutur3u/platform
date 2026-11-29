import { useId } from 'react';
import { defaultHostname } from '../../hosting/host-routing.ts';
import { fill, type StudioCopy } from './surface-copy.ts';

export const worldsHostNamespace = 'worlds.tuturuuu.com';

export function StudioHostingNotice({
  copy,
  label,
  customDomains = [],
}: {
  copy: StudioCopy;
  /** Published world label; previews `<label>.worlds.tuturuuu.com`. */
  label?: string | null;
  customDomains?: readonly string[];
}) {
  const titleId = useId();
  const host =
    (label && defaultHostname(label, worldsHostNamespace)) ||
    copy.hostingDefault;

  return (
    <aside
      aria-labelledby={titleId}
      data-host={host}
      className="space-y-2 rounded-lg border border-info/30 bg-info/10 p-4"
    >
      <h2 id={titleId} className="font-semibold text-sm tracking-tight">
        {copy.hostingTitle}
      </h2>
      <p className="break-words text-sm">
        {fill(copy.hostingBody, { host })
          .split(host)
          .flatMap((part, index) =>
            index === 0
              ? [part]
              : [
                  <code key={index} className="break-all font-mono text-xs">
                    {host}
                  </code>,
                  part,
                ]
          )}
      </p>
      {customDomains.length > 0 && (
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{copy.customDomains}</p>
          <ul className="flex min-w-0 flex-wrap gap-2">
            {customDomains.map((domain) => (
              <li key={domain} className="min-w-0">
                <code className="break-all rounded bg-background px-1.5 py-0.5 font-mono text-xs">
                  {domain}
                </code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
