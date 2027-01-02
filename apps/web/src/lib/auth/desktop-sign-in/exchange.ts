import type { NextRequest } from 'next/server';
import { desktopSignInNotFound } from './config';

// Stay closed independently of page availability pending signed Mac proof.
export async function exchangeDesktopSignIn(_request: NextRequest) {
  return desktopSignInNotFound();
}
