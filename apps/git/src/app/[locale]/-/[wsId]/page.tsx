import { redirect } from '@tuturuuu/start-bridge/next/navigation';

export default async function GitAdminIndex({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  const { wsId } = await params;
  redirect(`/-/${wsId}/repositories`);
}
