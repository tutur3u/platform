export const logWorkspaceError = (
  context: string,
  error: unknown,
  metadata?: Record<string, unknown>
) => {
  const logData = {
    context,
    error: error instanceof Error ? error.message : error,
    timestamp: new Date().toISOString(),
    ...metadata,
  };
  console.error(`[WorkspaceHelper] ${context}:`, logData);
};
