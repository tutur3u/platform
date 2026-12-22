import type { ReactNode } from 'react';

/** A titled group of settings rows on one raised Sorbet surface. */
export function SettingsSection({ id, title, description, children, action }: { id?: string; action?: ReactNode; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className="settings-section">
      <div className="settings-section-heading">
        <div className="flex items-center justify-between gap-2">
          <h3 id={id ? `${id}-title` : undefined} className="font-semibold text-base">
            {title}
          </h3>
          {action}
        </div>
        {description && <p className="text-muted-foreground text-sm">{description}</p>}
      </div>
      <div data-slot="settings-card" className="divide-y rounded-lg border bg-card">{children}</div>
    </section>
  );
}

export function SettingsRow({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="settings-row flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <div data-slot="settings-row-title" className="font-medium text-sm">{label}</div>
        {hint && <div data-slot="settings-row-description" className="text-muted-foreground text-sm">{hint}</div>}
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:justify-end">{children}</div>
    </div>
  );
}
