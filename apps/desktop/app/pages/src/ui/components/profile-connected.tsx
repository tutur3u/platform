import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Waypoints } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { Organization } from '../../profile/types';
import { useI18n } from '../i18n';
import { connectedQuery } from '../routes/profile/fill-api';
import { DateText } from './date-text';
import { Loading } from './loading';
import { OrganizationLinks } from './organization-links';
import { Panel } from './panel';
import { RecordLink } from './record-link';

const FIRST = 8;

/** What is linked to the contact who is the person, or to one of their organizations, the most relevant first. */
export function ProfileConnected({ organization }: { organization?: Organization }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(connectedQuery(organization?.id));
  const [all, setAll] = useState(false);
  const items = data?.items ?? [];
  const root = organization ? { id: organization.id, title: organization.name } : data?.me;
  const rest = Math.min(items.length, data?.total ?? 0) - FIRST;
  return (
    <Panel title={t(organization ? 'connected.toIt' : 'connected.title')} action={data && data.total > 0 && <Badge variant="secondary" className="shrink-0 tabular-nums"><span aria-hidden="true">{data.total}</span><span className="sr-only">{t('connected.count', { n: data.total })}</span></Badge>}>
      {error ? <p role="alert" className="text-sm">{errorMessage(error)}</p> : !data ? <Loading />
        : !items.length ? <p className="text-muted-foreground text-sm">{root ? t('connected.none', { name: root.title || t('records.untitled') }) : t('connected.choose')}</p>
          : <>
            <ul className="space-y-2 text-sm">
              {(all ? items : items.slice(0, FIRST)).map(({ record, label, date }) => (
                <li key={record.id} className="flex min-w-0 flex-col">
                  <RecordLink record={record} />
                  <span className="truncate pl-5 text-muted-foreground text-xs">{label && `${label} · `}<DateText value={date} relative={false} /></span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              {!all && rest > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setAll(true)}>{t('timeline.more', { n: rest })}</Button>}
              {root && <Button asChild size="sm" variant="outline"><Link to="/graph" search={{ focus: root.id }}><Waypoints aria-hidden="true" />{t('connected.graph')}</Link></Button>}
            </div>
          </>}
      {organization && <OrganizationLinks key={organization.id} organization={organization} />}
    </Panel>
  );
}
