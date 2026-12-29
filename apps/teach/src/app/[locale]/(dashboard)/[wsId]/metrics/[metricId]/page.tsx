import { redirect } from '@/i18n/navigation';
import { MetricMarkingPage } from '@/components/teach-operations/marking/marking-page';
import { requireTeachPageWorkspace } from '@/lib/teach-page-access';

export default async function TeachMetricMarkingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; metricId: string; wsId: string }>;
  searchParams: Promise<{ course?: string }>;
}) {
  const { locale, metricId, wsId } = await params;
  const { course } = await searchParams;
  await requireTeachPageWorkspace({
    locale,
    path: `metrics/${metricId}${course ? `?course=${encodeURIComponent(course)}` : ''}`,
    wsId,
  });
  if (!course) return redirect({ href: `/${wsId}/metrics`, locale });

  return (
    <MetricMarkingPage
      courseId={course}
      itemId={metricId}
      key={metricId}
      wsId={wsId}
    />
  );
}
