// The Worker env binding exposed by the Cloudflare runtime. Worlds reads only
// plain text bindings from it, so callers narrow the value themselves.
declare module 'cloudflare:workers' {
  export const env: unknown;
}
