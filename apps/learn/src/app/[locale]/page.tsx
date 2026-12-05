import { getSatelliteAppSession } from '@tuturuuu/satellite/auth';
import { runtimeAppBase } from '@tuturuuu/start-bridge/app-url';
import { createPageMetadata } from '@tuturuuu/utils/common/metadata';
import { APP_SEO_POLICY } from '@tuturuuu/utils/seo';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LearnLanding } from '@/components/learn-landing';

interface Props {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const isVietnamese = locale === 'vi';

  const inLms = runtimeAppBase() === '/lms/learn';

  const { origin, basePath } = APP_SEO_POLICY.learn;

  return createPageMetadata({
    baseUrl: inLms ? origin : `${origin}${basePath}`,
    description: isVietnamese
      ? 'Theo dõi bài học, luyện tập, bài tập, điểm số và tiến độ học tập trong một không gian học tập Tuturuuu.'
      : 'Follow lessons, practice, assignments, marks, and learning progress in one focused Tuturuuu student portal.',
    indexable: !inLms,
    locale,
    localePrefix: 'never',
    pathname: inLms ? '/lms/learn' : '/',
    siteName: 'Learn',
    title: isVietnamese ? 'Cổng học tập Tuturuuu' : 'Tuturuuu Student Portal',
  });
}

export default async function IndexPage() {
  const appSession = await getSatelliteAppSession('learn');

  if (appSession) redirect('/dashboard');

  return <LearnLanding dashboardHref="/login?next=/dashboard" />;
}
