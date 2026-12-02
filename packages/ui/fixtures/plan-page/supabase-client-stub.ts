// The static fixture has no Supabase session; the agenda editor's task sync gets an inert client.
export function createClient() {
  return {
    from: () => ({
      update: () => ({ eq: async () => ({ error: null }) }),
      select: () => ({ eq: async () => ({ data: [], error: null }) }),
    }),
  };
}
