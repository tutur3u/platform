import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPageAlternates } from '@/lib/seo/marketing-metadata';
import { loadSharedCourseContent } from '@/lib/share/load-shared-course';
import { ModuleViewer } from './module-viewer';

interface Props {
  params: Promise<{
    locale: string;
    moduleId: string;
    resourceId: string;
    type: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, moduleId, resourceId, type } = await params;

  if (type !== 'course') {
    return { title: 'Shared Content' };
  }

  return {
    title: 'Course Module',
    description: 'View shared course module content.',
    alternates: getPageAlternates(
      `/share/${type}/${encodeURIComponent(resourceId)}/modules/${encodeURIComponent(moduleId)}`,
      locale
    ),
  };
}

export default async function ShareModulePage({ params }: Props) {
  const { type, resourceId, moduleId } = await params;

  if (type !== 'course') notFound();

  const sharedCourse = await loadSharedCourseContent(resourceId);
  if (!sharedCourse) notFound();

  const moduleIndex = sharedCourse.modules.findIndex(
    (module) => module.id === moduleId
  );

  if (moduleIndex === -1) notFound();

  const module = sharedCourse.modules[moduleIndex];
  if (!module) notFound();

  const previousModuleId = sharedCourse.modules[moduleIndex - 1]?.id ?? null;
  const nextModuleId = sharedCourse.modules[moduleIndex + 1]?.id ?? null;

  return (
    <ModuleViewer
      group={sharedCourse.group}
      module={module}
      moduleIndex={moduleIndex + 1}
      totalModules={sharedCourse.modules.length}
      previousModuleId={previousModuleId}
      nextModuleId={nextModuleId}
    />
  );
}
