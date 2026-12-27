const FREE = new Set(['ollama', 'lmstudio', 'builtin', 'sample']);

/** Whether a provider's models run without a bill: a model server of the person's own, or invented data. */
export const isFree = (provider: string) => FREE.has(provider);
