import { NextResponse } from '@tuturuuu/start-bridge/next/server';

export function GET(request: Request) {
  return NextResponse.redirect(new URL('/login', request.url));
}
