import type { NextRequest } from 'next/server';
import { desktopSignInNotFound } from '@/lib/auth/desktop-sign-in/config';
import { isDesktopSignInOpen } from '@/lib/auth/desktop-sign-in/offer';
import { startDesktopSignIn } from '@/lib/auth/desktop-sign-in/start';

export async function POST(request: NextRequest) {
  if (!(await isDesktopSignInOpen())) return desktopSignInNotFound();
  return startDesktopSignIn(request);
}
