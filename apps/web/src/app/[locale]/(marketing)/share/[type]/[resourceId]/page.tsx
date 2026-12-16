import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPageAlternates } from '@/lib/seo/marketing-metadata';
import { loadSharedCourseContent } from '@/lib/share/load-shared-course';
import { CourseViewer } from './course-viewer';

interface Props {
  params: Promise<{
    locale: string;
    type: string;
    resourceId: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, resourceId, type } = await params;

  if (type !== 'course') {
    return { title: 'Shared Content' };
  }

  return {
    title: 'Course Content',
    description: 'View shared course content.',
    alternates: getPageAlternates(
      `/share/${type}/${encodeURIComponent(resourceId)}`,
      locale
    ),
  };
}

export default async function SharePage({ params }: Props) {
  const { type, resourceId } = await params;

  // Only support 'course' type for now
  if (type !== 'course') notFound();

  const sharedCourse = await loadSharedCourseContent(resourceId);
  if (!sharedCourse) notFound();

  return (
    <CourseViewer
      group={sharedCourse.group}
      modules={sharedCourse.modules}
      resourceId={resourceId}
    />
  );
}
