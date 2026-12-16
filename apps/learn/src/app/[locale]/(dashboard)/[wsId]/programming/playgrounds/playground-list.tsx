import type { PlaygroundIndex } from '@tuturuuu/types/primitives/playgrounds';
import { Link } from '@/i18n/navigation';

/** One titled group of playground cards; renders nothing when empty. */
export function PlaygroundList({
  wsId,
  title,
  hint,
  projects,
}: {
  wsId: string;
  title: string;
  hint: string;
  projects: PlaygroundIndex['projects'];
}) {
  if (!projects.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-medium text-muted-foreground text-sm">{title}</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {projects.map((project) => (
          <Link
            key={project.id}
            href={`/${wsId}/programming/playgrounds/${project.id}`}
            className="rounded-xl border p-5 transition-colors hover:bg-muted/40"
          >
            <h3 className="wrap-anywhere font-semibold">{project.name}</h3>
            <p className="mt-1 text-muted-foreground text-sm">
              {project.language} · {hint}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
