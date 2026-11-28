import type { WikiHeading } from '@tuturuuu/wiki-core/source';
import { cn } from '@tuturuuu/utils/format';

/** "On this page" list; ids match the renderer's `wiki-heading-` anchors. */
export function PrepToc({ toc, label }: { toc: WikiHeading[]; label: string }) {
  return (
    <nav aria-label={label} className="text-sm">
      <p className="mb-2 font-medium">{label}</p>
      <ul className="space-y-1 border-l">
        {toc.map((heading) => (
          <li key={heading.id}>
            <a
              href={`#${heading.id}`}
              className={cn(
                '-ml-px block border-transparent border-l py-0.5 text-muted-foreground hover:border-foreground hover:text-foreground',
                heading.depth === 2 && 'pl-3',
                heading.depth === 3 && 'pl-6',
                heading.depth >= 4 && 'pl-9'
              )}
            >
              {heading.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
