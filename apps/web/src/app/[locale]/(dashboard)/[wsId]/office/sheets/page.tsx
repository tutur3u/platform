import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeItemList } from '../_components/office-item-list';
import { requireOfficeKind } from '../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ cursor?: string | string[] }>;
}

export default async function OfficeSheetsPage({
  params,
  searchParams,
}: Props) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId }) => {
        await requireOfficeKind(wsId, 'sheet');
        const { cursor } = await searchParams;
        return (
          <OfficeItemList
            wsId={wsId}
            kind="sheet"
            cursor={typeof cursor === 'string' ? cursor : undefined}
          />
        );
      }}
    </WorkspaceWrapper>
  );
}
