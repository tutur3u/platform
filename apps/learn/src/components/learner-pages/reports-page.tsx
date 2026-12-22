'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@tuturuuu/ui/card';
import Link from 'next/link';
import { LearnerRequestError } from './learner-request-state';
import {
  listTulearnReports,
  type TulearnReportSummary,
} from '@tuturuuu/internal-api';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import {
  EmptyState,
  LoadingState,
  Section,
  usePageMotion,
  useStudentHref,
  useStudentId,
} from './shared';

export function ReportsPage({ wsId }: { wsId: string }) {
  const t = useTranslations();
  const studentId = useStudentId();
  const scopeRef = usePageMotion();
  const gradesHref = useStudentHref(`/${wsId}/marks`);
  const reports = useQuery({
    queryFn: () => listTulearnReports(wsId, studentId),
    queryKey: ['tulearn', wsId, studentId, 'reports'],
  });

  if (reports.isLoading) return <LoadingState />;
  if (reports.isError && !reports.data)
    return <LearnerRequestError retry={() => void reports.refetch()} />;

  return (
    <Section refValue={scopeRef} title={t('learnerWorkspace.progress')}>
      <Button asChild variant="outline">
        <Link href={gradesHref}>
          {t('marks.title')}
          <ArrowRight aria-hidden />
        </Link>
      </Button>
      <div className="grid gap-4 md:grid-cols-2">
        {reports.data?.reports.map((report) => (
          <ReportCard key={report.id} report={report} />
        ))}
      </div>
      {!reports.data?.reports.length ? (
        <EmptyState label={t('reports.empty')} />
      ) : null}
    </Section>
  );
}

function ReportCard({ report }: { report: TulearnReportSummary }) {
  const t = useTranslations();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{report.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mt-3 line-clamp-5 text-muted-foreground leading-7">
          {report.feedback || report.content}
        </p>
        {report.ai_assisted ? (
          <p className="mt-3 text-muted-foreground text-sm">
            {t('reports.ai_assisted')}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {report.course ? (
            <Badge className="border border-border bg-background text-foreground hover:bg-background">
              {report.course.name}
            </Badge>
          ) : null}
          {report.score != null ? (
            <Badge className="border border-border bg-primary text-primary-foreground hover:bg-primary">
              {report.score}
            </Badge>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
