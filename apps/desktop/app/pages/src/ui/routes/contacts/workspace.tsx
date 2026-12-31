import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { Pages, WebsiteButton, WorkspaceRead, type WorkspaceProps } from '../workspace-reader';
import { ContactList } from './contact-list';

export function WorkspacePeople({ source }: WorkspaceProps) {
  const { t, language } = useI18n();
  const vi = language === 'vi';
  const [from, setFrom] = useState(0);
  const [current, open] = useState<string>();
  const unnamed = vi ? 'Chưa có tên' : 'Unnamed person';
  const hidden = vi ? 'Bạn không có quyền xem một số thông tin.'
    : 'Some details are hidden because of your access.';
  const privateName = vi ? 'Tên bị ẩn' : 'Name hidden';
  const archived = vi ? 'Đã lưu trữ' : 'Archived';
  return (
    <div className="flex h-full min-h-0">
      <section className={`min-h-0 w-full flex-col border-r md:flex md:w-80 ${current ? 'hidden' : 'flex'}`}>
        <div className="space-y-2 p-4">
          <h1 className="font-semibold">{source.place.name}</h1>
          <p className="text-muted-foreground text-sm">
            {vi ? 'Chỉ xem. Quản lý mọi người và lời mời trên trang web.'
              : 'View only. Manage people and invitations on the website.'}
          </p>
          <WebsiteButton app="contacts" />
        </div>
        <WorkspaceRead source={source} request={['people', from]}
          read={() => source.list('people', { from })}>
          {({ rows, next }) => (
            <>
              {rows.length ? (
                <ContactList searching={false} current={current} onOpen={open}
                  rows={rows.map(({ id, fields }) => ({
                    id,
                    name: String(fields.name || (fields.nameHidden ? privateName : fields.email || unnamed)),
                    line: [
                      fields.archived && archived,
                      fields.nameHidden || fields.privateHidden ? hidden : (fields.name && fields.email) || fields.phone,
                    ].filter(Boolean).join(' · '),
                  }))} />
              ) : <p role="status" className="p-4">{from
                ? vi ? 'Trang này không còn ai.' : 'There are no people on this page.'
                : t('contacts.none')}</p>}
              <Pages from={from} step={50} next={next}
                go={(offset) => { open(undefined); setFrom(offset); }} />
            </>
          )}
        </WorkspaceRead>
      </section>
      <Page className={`min-w-0 flex-1 overflow-auto md:block ${current ? '' : 'hidden'}`}>
        {current ? (
          <>
            <Button variant="ghost" onClick={() => open(undefined)}>{t('contacts.back')}</Button>
            <div className="md:hidden"><WebsiteButton app="contacts" /></div>
            <WorkspaceRead source={source} request={['person', current]}
              read={() => source.read('person', current)}>
              {({ fields }) => (
                <div className="space-y-3 wrap-anywhere">
                  <h2 className="font-semibold text-xl">{fields.name || (fields.nameHidden ? privateName : unnamed)}</h2>
                  {fields.archived && <p>{archived}</p>}
                  {(fields.nameHidden || fields.privateHidden) && <p>{hidden}</p>}
                  {fields.address && <p>{t('contacts.address')} · {fields.address}</p>}
                  {fields.email && <p>{t('contacts.emails')} · {fields.email}</p>}
                  {fields.phone && <p>{t('contacts.phones')} · {fields.phone}</p>}
                </div>
              )}
            </WorkspaceRead>
          </>
        ) : <p>{t('contacts.choose')}</p>}
      </Page>
    </div>
  );
}
