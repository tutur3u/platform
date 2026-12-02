export function aiRequestErrorMetadata(error: unknown, requestId: string) {
  let errorName = 'UnknownError';
  if (error instanceof TypeError) errorName = 'TypeError';
  else if (error instanceof Error) errorName = 'Error';
  return { errorName, requestId };
}
