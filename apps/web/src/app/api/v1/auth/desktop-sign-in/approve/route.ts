import type { NextRequest } from 'next/server';
import { approveDesktopSignIn } from '@/lib/auth/desktop-sign-in/approve';
import { desktopSignInNotFound } from '@/lib/auth/desktop-sign-in/config';
import { isDesktopSignInOpen } from '@/lib/auth/desktop-sign-in/offer';

export async function POST(request: NextRequest) {
  if (!(await isDesktopSignInOpen())) return desktopSignInNotFound();
  return approveDesktopSignIn(request);
}
