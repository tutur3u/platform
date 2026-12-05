import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowRight, FlaskConical } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { Empty } from '@tuturuuu/ui/empty';
import { useCopy } from '../../../i18n';
import { loadWorkspaceProjects, signInRedirect } from '../../../lib/server-fns';
import { RESEARCH_BASE } from '../../../../cloudflare/routing';

/** All projects in a workspace that has Research turned on. */
export const Route = createFileRoute('/$locale/$wsId/')({
  loader: async ({ params }) => {
    const result = await loadWorkspaceProjects({ data: { wsId: params.wsId } });
    if (result.kind === 'signed-out')
      signInRedirect(`${RESEARCH_BASE}/${params.locale}/${params.wsId}`);
    return result.projects;
  },
  component: AllProjects,
});

function AllProjects() {
  const projects = Route.useLoaderData();
  const params = Route.useParams();
  const { m } = useCopy();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 px-4 py-6 md:px-10 md:py-10">
      <header className="flex flex-col gap-1">
        <h1 className="font-semibold text-2xl tracking-tight">
          {m.projects.title}
        </h1>
        <p className="text-muted-foreground text-sm">
          {m.projects.description}
        </p>
      </header>
      {projects.length === 0 ? (
        <Empty
          dashed
          headingLevel={2}
          icon={FlaskConical}
          title={m.projects.empty_title}
          description={m.projects.empty_description}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {projects.map((project, index) => (
            <li key={project.id}>
              <Card className="flex items-center gap-3 p-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-dynamic-teal/15 text-dynamic-teal">
                  <FlaskConical aria-hidden className="size-5" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <h2 className="truncate font-semibold">{project.name}</h2>
                  <p className="truncate text-muted-foreground text-sm">
                    {project.description ?? m.app.description}
                  </p>
                </div>
                <Button asChild variant={index === 0 ? 'default' : 'outline'}>
                  <Link
                    to="/$locale/$wsId/$projectId/home"
                    params={{ ...params, projectId: project.id }}
                  >
                    {m.projects.open}
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
