import { redirect } from '@tuturuuu/start-bridge/next/navigation';
import { connection } from '@tuturuuu/start-bridge/next/server';

export default async function IndexPage() {
  await connection();
  redirect('/personal');
}
