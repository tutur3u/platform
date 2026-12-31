import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { WebsiteButton, WorkspaceRead, type WorkspaceProps } from '../workspace-reader';

export function WorkspaceCms({ source }: WorkspaceProps) {
  const [section, select] = useState<string>();
  const { language, t } = useI18n();
  const vi = language === 'vi';
  const untitled = vi ? 'Chưa có tiêu đề' : 'Untitled';
  const denied = vi
    ? 'Không gian làm việc này có thể chưa thiết lập CMS hoặc bạn không có quyền truy cập.'
    : 'CMS may not be set up here or you may not have access.';
  const labels = new Map([
    ['published', vi ? 'Đang hiển thị' : 'Live'],
    ['draft', vi ? 'Bản nháp' : 'Draft'],
    ['scheduled', vi ? 'Đã lên lịch' : 'Scheduled'],
    ['archived', vi ? 'Đã lưu trữ' : 'Archived'],
  ]);
  return (
    <Page className="mx-auto max-w-3xl space-y-4 wrap-anywhere">
      <h1 className="font-semibold text-xl">{t('cms.name')} · {source.place.name}</h1>
      <p className="text-muted-foreground text-sm">
        {vi ? 'Chỉ xem tóm tắt. Hãy dùng trang web để chỉnh sửa vì lưu ở đây có thể thay thế nội dung đang hiển thị.'
          : 'Summaries only. Edit on the website because saving here could replace live content.'}
      </p>
      <WebsiteButton app="cms" />
      {section ? (
        <>
          <Button variant="outline" onClick={() => select(undefined)}>{t('cms.allSections')}</Button>
          <WorkspaceRead denied={denied} source={source} request={['entries', section]}
            read={() => source.list('entries', { collectionId: section })}>
            {({ rows }) => rows.length ? rows.map(({ id, fields }) => (
              <article key={id} className="space-y-2 border-t py-4">
                <p className="font-medium text-sm">{labels.get(String(fields.status))}</p>
                <h2 className="font-semibold">{fields.title || untitled}</h2>
                {fields.subtitle && <p>{fields.subtitle}</p>}
                {fields.summary && <p className="whitespace-pre-wrap">{fields.summary}</p>}
              </article>
            )) : <p role="status">{vi ? 'Chưa có nội dung.' : 'No entries yet.'}</p>}
          </WorkspaceRead>
        </>
      ) : (
        <WorkspaceRead denied={denied} source={source} request={['collections']} read={() => source.list('collections')}>
          {({ rows }) => rows.length ? rows.map(({ id, fields }) => (
            <button key={id} type="button" onClick={() => select(id)}
              className="block w-full rounded-lg p-3 text-left hover:bg-muted">
              <span className="block font-medium">{fields.title || untitled}
                {fields.enabled === false && <span className="ml-2 text-muted-foreground text-sm">{vi ? 'Đã tắt' : 'Off'}</span>}
              </span>
              <span className="text-muted-foreground text-sm">{fields.description}</span>
            </button>
          )) : <p role="status">{t('cms.noSections')}</p>}
        </WorkspaceRead>
      )}
    </Page>
  );
}
