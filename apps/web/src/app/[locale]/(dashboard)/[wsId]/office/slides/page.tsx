import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeItemList } from '../_components/office-item-list';
import { requireOfficeKind } from '../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ cursor?: string | string[] }>;
}

export default async function OfficeSlidesPage({
  params,
  searchParams,
}: Props) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId }) => {
        await requireOfficeKind(wsId, 'slides');
        const { cursor } = await searchParams;
        return (
          <OfficeItemList
            wsId={wsId}
            kind="slides"
            cursor={typeof cursor === 'string' ? cursor : undefined}
          />
        );
      }}
    </WorkspaceWrapper>
  );
}
