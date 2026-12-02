export function aiErrorName(error: unknown) {
  if (error instanceof TypeError) return 'TypeError';
  return error instanceof Error ? 'Error' : 'UnknownError';
}

export function aiRequestErrorMetadata(error: unknown, requestId: string) {
  return { errorName: aiErrorName(error), requestId };
}

export function databaseErrorCode(code: unknown) {
  return typeof code === 'string' &&
    /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)
    ? code
    : null;
}
