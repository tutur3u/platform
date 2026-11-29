import type { InternalApiError } from '@tuturuuu/internal-api/client';

export function cliErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'InternalApiError') {
    const { workspaceRequest } = error as InternalApiError;
    if (workspaceRequest) {
      const { baseUrl, workspaceId } = workspaceRequest;
      return `${error.message} (base URL: ${baseUrl}, workspaceId: ${workspaceId})`;
    }
  }
  return error.message;
}
