export const WORLDS_BASE_PATH = '/worlds';
export const WORLDS_APEX_ORIGIN = 'https://tuturuuu.com';
export const WORLDS_LOGIN_PATH = `${WORLDS_BASE_PATH}/login`;
export const WORLDS_CALLBACK_PATH = `${WORLDS_BASE_PATH}/verify-token`;
export const WORLDS_LOGOUT_PATH = `${WORLDS_BASE_PATH}/logout`;
export const WORLDS_SESSION_STATUS_PATH = `${WORLDS_BASE_PATH}/api/session`;

const hivePath = `${WORLDS_BASE_PATH}/hive`;

export function worldsLabsRedirect(pathname: string): string | undefined {
  if (pathname === hivePath || pathname.startsWith(`${hivePath}/`)) {
    return `${WORLDS_BASE_PATH}/labs${pathname.slice(hivePath.length)}`;
  }
}
