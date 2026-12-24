import { cn } from '@tuturuuu/utils/format';
import type { ReleaseApp } from './product-releases';

/**
 * Narrows the page to one app.
 *
 * Plain links that change only the query, so they keep the language of the
 * address and work without a script. The desktop app opens the same page.
 */
export function AppFilter({
  active,
  apps,
  label,
}: {
  active: ReleaseApp | null;
  apps: { id: ReleaseApp | null; name: string }[];
  label: string;
}) {
  return (
    <nav aria-label={label} className="px-4 pt-4 sm:px-6 lg:px-8">
      <ul className="flex flex-wrap justify-center gap-2">
        {apps.map(({ id, name }) => (
          <li key={name}>
            <a
              aria-current={id === active ? 'page' : undefined}
              className={cn(
                'inline-flex h-10 items-center rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                id === active
                  ? 'border-foreground/25 bg-foreground/10 text-foreground'
                  : 'border-foreground/10 text-foreground/60 hover:border-foreground/25 hover:text-foreground'
              )}
              href={id ? `?app=${id}` : '?'}
            >
              {name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
