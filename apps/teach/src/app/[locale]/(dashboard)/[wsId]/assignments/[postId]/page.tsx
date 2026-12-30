import { redirect } from '@/i18n/navigation';
import { PostMarkingPage } from '@/components/teach-operations/marking/marking-page';
import { requireTeachPageWorkspace } from '@/lib/teach-page-access';

export default async function TeachAssignmentMarkingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; postId: string; wsId: string }>;
  searchParams: Promise<{ course?: string }>;
}) {
  const { locale, postId, wsId } = await params;
  const { course } = await searchParams;
  await requireTeachPageWorkspace({
    locale,
    path: `assignments/${postId}${course ? `?course=${encodeURIComponent(course)}` : ''}`,
    wsId,
  });
  if (!course) return redirect({ href: `/${wsId}/assignments`, locale });

  return (
    <PostMarkingPage
      courseId={course}
      itemId={postId}
      key={postId}
      wsId={wsId}
    />
  );
}
