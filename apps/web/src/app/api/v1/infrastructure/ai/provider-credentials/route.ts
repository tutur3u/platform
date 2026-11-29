import { connection } from 'next/server';
import { handle } from './handler';

export async function GET(request: Request) {
  await connection();
  return handle(request, 'list');
}

export function POST(request: Request) {
  return handle(request, 'create');
}
