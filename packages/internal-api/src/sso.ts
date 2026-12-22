import { getInternalApiClient, type InternalApiClientOptions } from './client';

export const SSO_NAME_ID_FORMAT =
  'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent';
export const SSO_EMAIL_NAME_ID_FORMAT =
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
export type SsoNameIdFormat =
  | typeof SSO_NAME_ID_FORMAT
  | typeof SSO_EMAIL_NAME_ID_FORMAT;
export type SsoRequestSigning =
  | { mode: 'unsigned' }
  | { mode: 'required'; certificate: string };
export interface SsoClientInput {
  displayName: string;
  domains: string[];
  entityId: string;
  acsUrl: string;
  nameIdFormat: SsoNameIdFormat;
  requestSigning: SsoRequestSigning;
}
export interface SsoManagedClient extends Omit<
  SsoClientInput,
  'requestSigning'
> {
  id: string;
  enabled: boolean;
  revision: number;
  requestSigningMode: 'unsigned' | 'required' | null;
  spCertificate: string | null;
}
export interface SsoOverview {
  clients: SsoManagedClient[];
  globalEnabled: boolean;
}
export interface SsoMember {
  userId: string;
  displayName: string | null;
  /** The confirmed address, or null. Naming the person approves it. */
  email: string | null;
  active: boolean;
  revision: number;
}
export interface SsoPublicKey {
  kid: string;
  status: 'pending' | 'active' | 'retiring' | 'revoked';
  revision: number;
  publicCertificate: string;
  notBefore: string;
  notAfter: string;
  createdAt: string;
  activatedAt: string | null;
  retiredAt: string | null;
  revokedAt: string | null;
}
export interface SsoAuditEvent {
  id: string;
  eventType: string;
  revision: number;
  createdAt: string;
}
/** A named person whose current address is not the approved one. */
export interface SsoEmailReview {
  userId: string;
  approvedEmail: string | null;
  currentEmail: string | null;
  revision: number;
  /** False when the address is unconfirmed, used before or in another domain. */
  approvable: boolean;
}
export interface SsoClientDetail {
  members: SsoMember[];
  keys: SsoPublicKey[];
  audit: SsoAuditEvent[];
  emailReviews: SsoEmailReview[];
  setup: { metadataUrl: string; entityId: string; ssoUrl: string } | null;
}
export type SsoClientUpdate = SsoClientInput & {
  expectedRevision: number;
  enabled: boolean;
  confirmEnable?: boolean;
};
const base = (wsId: string) =>
  `/api/v1/workspaces/${encodeURIComponent(wsId)}/sso/clients`;
export function listSsoClients(
  wsId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<SsoOverview>(base(wsId), {
    cache: 'no-store',
  });
}
export function getSsoClientDetail(
  wsId: string,
  clientId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<SsoClientDetail>(
    `${base(wsId)}/${encodeURIComponent(clientId)}`,
    { cache: 'no-store' }
  );
}
export function createSsoClient(
  wsId: string,
  input: SsoClientInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ id: string; revision: number }>(
    base(wsId),
    {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}
export function updateSsoClient(
  wsId: string,
  clientId: string,
  input: SsoClientUpdate,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ id: string; revision: number }>(
    `${base(wsId)}/${encodeURIComponent(clientId)}`,
    {
      method: 'PATCH',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}
export type SsoAssignmentInput = {
  userId: string;
  expectedRevision: number;
} & (
  | { active: true; /** The address the manager saw. */ email: string }
  | { active: false }
);
export function setSsoAssignment(
  wsId: string,
  clientId: string,
  input: SsoAssignmentInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ ok: true }>(
    `${base(wsId)}/${encodeURIComponent(clientId)}/assignments`,
    {
      method: 'PUT',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

export function setSsoClientEnabled(
  wsId: string,
  clientId: string,
  input: {
    expectedRevision: number;
    enabled: boolean;
    confirmEnable?: boolean;
  },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ id: string; revision: number }>(
    `${base(wsId)}/${encodeURIComponent(clientId)}/activation`,
    {
      method: 'PUT',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

function writeSsoClientPart(
  wsId: string,
  clientId: string,
  part: 'keys' | 'emails',
  method: 'POST' | 'PUT',
  input: unknown,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ ok: true }>(
    `${base(wsId)}/${encodeURIComponent(clientId)}/${part}`,
    {
      method,
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

/** Registers a public certificate; it does not sign until it is promoted. */
export const registerSsoSigningKey = (
  wsId: string,
  clientId: string,
  input: { kid: string; certificate: string },
  options?: InternalApiClientOptions
) => writeSsoClientPart(wsId, clientId, 'keys', 'POST', input, options);

export const changeSsoSigningKey = (
  wsId: string,
  clientId: string,
  input: {
    kid: string;
    expectedRevision: number;
    action: 'promote' | 'revoke';
  },
  options?: InternalApiClientOptions
) => writeSsoClientPart(wsId, clientId, 'keys', 'PUT', input, options);

export const approveSsoEmail = (
  wsId: string,
  clientId: string,
  input: { userId: string; expectedRevision: number; email: string },
  options?: InternalApiClientOptions
) => writeSsoClientPart(wsId, clientId, 'emails', 'PUT', input, options);
