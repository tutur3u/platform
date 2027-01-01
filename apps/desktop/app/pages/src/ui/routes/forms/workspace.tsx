import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { Pages, WebsiteButton, WorkspaceRead, type WorkspaceProps } from '../workspace-reader';
import { plain } from './words';

function Answers({ source, form }: WorkspaceProps & { form: string }) {
  const vi = useI18n().language === 'vi';
  const [from, go] = useState(0);
  return (
    <WorkspaceRead source={source} request={['responses', form, from]}
      read={() => source.list('responses', { form, from })}>
      {({ rows, next }) => (
        <>
          <p className="text-muted-foreground text-sm">
            {vi ? 'Xem người gửi và thời gian gửi trên trang web.' : 'The website shows who responded and when.'}
          </p>
          {!rows.length && <p role="status">{from
            ? vi ? 'Trang này không còn phản hồi.' : 'There are no more responses on this page.'
            : vi ? 'Chưa có phản hồi.' : 'No responses yet.'}</p>}
          {rows.map(({ id, fields }, index) => {
            const answers: [string, string][] = JSON.parse(String(fields.answers));
            return (
              <section key={id} className="space-y-2 border-t py-4">
                <h3 className="font-semibold">{vi ? 'Phản hồi' : 'Response'} {from + index + 1}</h3>
                {!answers.length && <p>{vi ? 'Không có câu trả lời.' : 'No answers.'}</p>}
                {answers.map(([label, value], i) => (
                  <dl key={i}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="whitespace-pre-wrap">{value}</dd>
                  </dl>
                ))}
              </section>
            );
          })}
          <Pages from={from} step={10} next={next} go={go} />
        </>
      )}
    </WorkspaceRead>
  );
}

export function WorkspaceForms({ source }: WorkspaceProps) {
  const { language, t } = useI18n();
  const vi = language === 'vi';
  const [current, select] = useState<string>();
  const [answers, show] = useState(false);
  const status = (value: unknown) => value === 'published'
    ? vi ? 'Đã xuất bản' : 'Published'
    : value === 'closed' ? vi ? 'Đã đóng' : 'Closed' : vi ? 'Bản nháp' : 'Draft';
  return (
    <Page className="mx-auto max-w-3xl space-y-4 wrap-anywhere">
      <h1 className="font-semibold text-xl">{t('forms.title')} · {source.place.name}</h1>
      <p className="text-muted-foreground text-sm">
        {vi ? 'Chỉ xem văn bản và phản hồi. Mở trang web để xem đầy đủ, chỉnh sửa hoặc xuất bản.'
          : 'View text and responses here. Open the website for the full form, editing or publishing.'}
      </p>
      <WebsiteButton app="forms" />
      {current ? (
        <>
          <Button variant="outline" onClick={() => { select(undefined); show(false); }}>
            {t('forms.title')}
          </Button>
          <WorkspaceRead source={source} request={['form', current]}
            read={() => source.read('form', current)}>
            {({ fields }) => (
              <div className="space-y-3">
                <h2 className="font-semibold">{plain(String(fields.title)) || t('forms.untitled')}</h2>
                <p>{status(fields.status)}</p>
                <p>{plain(String(fields.description))}</p>
                <Button variant="outline" onClick={() => show(!answers)}>
                  {answers ? t('forms.questions') : vi ? 'Phản hồi' : 'Responses'}
                </Button>
                {answers ? <Answers source={source} form={current} /> :
                  (JSON.parse(String(fields.lines)) as string[]).map((line, index) =>
                    <p key={index}>{plain(line)}</p>)}
              </div>
            )}
          </WorkspaceRead>
        </>
      ) : (
        <WorkspaceRead source={source} request={['forms']} read={() => source.list('forms')}>
          {({ rows }) => rows.length ? rows.map(({ id, fields }) => (
            <button type="button" key={id} onClick={() => select(id)}
              className="flex w-full items-center justify-between gap-3 rounded-lg p-3 text-left hover:bg-muted">
              <span>{plain(String(fields.title)) || t('forms.untitled')}</span>
              <span className="shrink-0 text-muted-foreground text-sm">{status(fields.status)}</span>
            </button>
          )) : <p role="status">{vi ? 'Không có biểu mẫu nào để hiển thị. Hãy kiểm tra trên trang web nếu thiếu biểu mẫu.' : 'No forms returned. Check the website if you expected to see one.'}</p>}
        </WorkspaceRead>
      )}
    </Page>
  );
}
