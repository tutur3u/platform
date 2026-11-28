import { connection } from 'next/server';
import { exchangePublicWikiShare } from '@/lib/wiki/public-share';

export async function GET(
  _request: Request,
  {
    params,
  }: { params: Promise<{ locale: string; token: string; path?: string[] }> }
) {
  await connection();
  return exchangePublicWikiShare(await params);
}
