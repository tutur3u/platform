import type { ReactNode } from 'react';
import { useReviewWaiting } from '../../lib/ports/use-review-waiting';
import { ProjectMobileDock } from './mobile-nav';
import { type ProjectShellParams, ProjectSidebar } from './project-sidebar';

/**
 * Research project shell. Desktop: task sidebar beside the page. Phone: each
 * page renders its own top bar (title and actions, no Back), and the
 * floating dock carries the destinations; content reserves dock clearance
 * through the shared structure-content slot.
 */
export function ProjectShell({
  params,
  projectName,
  children,
}: {
  params: ProjectShellParams;
  projectName: string;
  children: ReactNode;
}) {
  // Facts and ideas waiting for a check, shown on the Review destination.
  const reviewCount = useReviewWaiting(params.projectId) ?? 0;
  return (
    <div className="flex min-h-dvh bg-background">
      <ProjectSidebar
        params={params}
        projectName={projectName}
        reviewCount={reviewCount}
      />
      <div
        data-slot="structure-content"
        className="flex min-w-0 flex-1 flex-col"
      >
        {children}
      </div>
      <ProjectMobileDock params={params} reviewCount={reviewCount} />
    </div>
  );
}
