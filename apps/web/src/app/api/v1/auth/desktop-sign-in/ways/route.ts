import type { NextRequest } from 'next/server';
import { desktopSignInNotFound } from '@/lib/auth/desktop-sign-in/config';
import { isDesktopSignInOpen } from '@/lib/auth/desktop-sign-in/offer';
import { offeredWays } from '@/lib/auth/desktop-sign-in/ways';

export async function GET(request: NextRequest) {
  if (!(await isDesktopSignInOpen())) return desktopSignInNotFound();
  return offeredWays(new URL(request.url).searchParams);
}
