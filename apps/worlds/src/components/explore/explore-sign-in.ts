import { WORLDS_SESSION_STATUS_PATH } from '../../mount.ts';

export type HallAccount = { label: string; binding: string };

export async function readHallAccount(): Promise<HallAccount | null> {
  try {
    const response = await fetch(WORLDS_SESSION_STATUS_PATH, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 200) return null;
    const account = await response.json();
    if (
      typeof account?.label !== 'string' ||
      !account.label ||
      typeof account.binding !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(account.binding)
    )
      return null;
    return account;
  } catch {
    return null;
  }
}
