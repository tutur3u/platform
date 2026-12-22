import { NextResponse } from 'next/server';

/** Events reach Google through the workspace calendar sync. */
export function POST() {
  return NextResponse.json(
    { error: 'This endpoint is no longer available', code: 'GONE' },
    { status: 410 }
  );
}
