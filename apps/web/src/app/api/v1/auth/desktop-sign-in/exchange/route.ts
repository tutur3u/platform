import type { NextRequest } from 'next/server';
import { desktopSignInNotFound } from '@/lib/auth/desktop-sign-in/config';
import { exchangeDesktopSignIn } from '@/lib/auth/desktop-sign-in/exchange';
import { isDesktopSignInOpen } from '@/lib/auth/desktop-sign-in/offer';

export async function POST(request: NextRequest) {
  if (!(await isDesktopSignInOpen())) return desktopSignInNotFound();
  return exchangeDesktopSignIn(request);
}
