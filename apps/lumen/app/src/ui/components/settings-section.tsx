import type { ReactNode, Ref } from 'react';

/** Moves to one part of a settings page once what is above it has its final height. */
export const showPart = (id?: string) => { if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' }); };

/** A titled group of settings rows on one raised Sorbet surface. */
export function SettingsSection({ id, title, description, children, action, lead, list }: { /** A ref for the box around the rows, as `settles`. */ list?: Ref<HTMLDivElement>; id?: string; action?: ReactNode; /** Stands before the title. */ lead?: ReactNode; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className="settings-section">
      <div className="settings-section-heading flex items-end justify-between gap-4">
        {lead}
        <div className={lead ? '-ml-3 min-w-0 flex-1 self-center' : 'min-w-0 space-y-0.5'}>
          <h3 id={id ? `${id}-title` : undefined} className="font-semibold text-base tracking-tight">{title}</h3>
          {description && <p className="text-muted-foreground text-sm">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div ref={list} data-slot="settings-card" className="divide-y rounded-xl border bg-card [&>form]:divide-y">{children}</div>
    </section>
  );
}

export function SettingsRow({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="settings-row flex flex-col gap-2 p-4 md:px-5 has-[[role=switch]]:flex-row has-[[role=switch]]:items-center has-[[role=switch]]:justify-between has-[[role=switch]]:gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5 sm:flex-1">
        <div data-slot="settings-row-title" className="font-medium text-sm">{label}</div>
        {hint && <div data-slot="settings-row-description" className="text-muted-foreground text-sm">{hint}</div>}
      </div>
      <div className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-2 sm:max-w-[65%] sm:shrink-0 sm:justify-end">{children}</div>
    </div>
  );
}
