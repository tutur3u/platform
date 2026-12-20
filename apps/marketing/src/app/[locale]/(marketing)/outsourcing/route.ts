import { serveDocument } from '../services/document';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;
  return serveDocument('/outsourcing', locale);
}
