import { getSatelliteAppSession } from '@tuturuuu/satellite/auth';
import { runtimeAppBase } from '@tuturuuu/start-bridge/app-url';
import { createPageMetadata } from '@tuturuuu/utils/common/metadata';
import { APP_SEO_POLICY } from '@tuturuuu/utils/seo';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { TeachHome } from '@/components/teach-home';

interface Props {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const isVietnamese = locale === 'vi';

  const inLms = runtimeAppBase() === '/lms/teach';

  const { origin, basePath } = APP_SEO_POLICY.teach;

  return createPageMetadata({
    baseUrl: inLms ? origin : `${origin}${basePath}`,
    description: isVietnamese
      ? 'Lập kế hoạch khóa học, quản lý lớp học và theo dõi tiến độ học viên với cổng giáo viên Tuturuuu.'
      : 'Plan courses, manage classrooms, and follow learner progress with the focused Tuturuuu educator portal.',
    indexable: !inLms,
    locale,
    localePrefix: 'never',
    pathname: inLms ? '/lms/teach' : '/',
    siteName: 'Teach',
    title: isVietnamese
      ? 'Cổng giáo viên Tuturuuu'
      : 'Tuturuuu Educator Portal',
  });
}

export default async function TeachPage() {
  const appSession = await getSatelliteAppSession('teach');

  if (appSession) redirect('/dashboard');

  return <TeachHome dashboardHref="/login?next=/dashboard" />;
}
