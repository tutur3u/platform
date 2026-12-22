type KeyRowResult = {
  data: { encrypted_key: string } | null;
  error: { code: string } | null;
};

/** Reads of `workspace_encryption_keys`, by default without a key row. */
export function workspaceKeyTable(
  readKeyRow: () => KeyRowResult = () => ({ data: null, error: null })
) {
  return {
    select: () => ({
      eq: () => ({ maybeSingle: async () => readKeyRow() }),
    }),
  };
}
