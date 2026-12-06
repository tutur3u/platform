import type { PayEnvironment } from './worker';

/**
 * The service-binding shape the Cloudflare build emits for ABUSE_GUARD in the
 * generated Worker environment. The native binding-type harness assigns that
 * environment to PayEnvironment, so `type-check:cloudflare` fails here first
 * when PayEnvironment stops accepting it.
 */
type EmittedServiceBinding = {
  fetch(input: URL | RequestInfo, init?: RequestInit): Promise<Response>;
  connect(address: string, options?: unknown): unknown;
};

declare const emitted: EmittedServiceBinding;

export const emittedAbuseGuardAccepted: PayEnvironment['ABUSE_GUARD'] = emitted;
