import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it, vi } from 'vitest';
import {
  describeWorkspaceAccessRemovalError,
  describeWorkspaceAccessRoleSaveError,
  getWorkspaceAccessRemovalToastOptions,
} from './workspace-access-removal-error';

const text = {
  creator: 't:ws-members.creator_removal_refused',
  fallback: 't:common.error',
  lastManager: 't:ws-members.last_manager_removal_refused',
  billingOpen: 't:ws-members.last_member_billing_open',
  planActive: 't:ws-members.last_member_plan_active',
};

describe('describeWorkspaceAccessRemovalError', () => {
  it('translates the last-manager refusal instead of showing the server text', () => {
    const error = new InternalApiError(
      'At least one member must be able to manage members',
      409,
      'WORKSPACE_LAST_MANAGER'
    );

    expect(describeWorkspaceAccessRemovalError(error, text)).toBe(
      't:ws-members.last_manager_removal_refused'
    );
  });

  it('translates the creator refusal', () => {
    const error = new InternalApiError(
      'The workspace creator cannot be removed',
      403,
      'WORKSPACE_CREATOR_PROTECTED'
    );

    expect(describeWorkspaceAccessRemovalError(error, text)).toBe(
      't:ws-members.creator_removal_refused'
    );
  });

  it('translates the refusal to leave a paid workspace without members', () => {
    const error = new InternalApiError(
      'This workspace still has paid billing',
      409,
      'WORKSPACE_PLAN_ACTIVE'
    );

    expect(describeWorkspaceAccessRemovalError(error, text)).toBe(
      't:ws-members.last_member_plan_active'
    );
    expect(
      getWorkspaceAccessRemovalToastOptions(error, 'Billing')
    ).toBeUndefined();

    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    error.billingUrl = 'https://pay.example/ws/billing';
    const options = getWorkspaceAccessRemovalToastOptions(error, 'Billing');
    expect(options?.action.label).toBe('Billing');
    options?.action.onClick();
    expect(assign).toHaveBeenCalledWith('https://pay.example/ws/billing');
    vi.unstubAllGlobals();
  });

  it('names support when the reader cannot end the billing', () => {
    const error = new InternalApiError(
      'This workspace still has open billing',
      409,
      'WORKSPACE_BILLING_OPEN'
    );

    expect(describeWorkspaceAccessRemovalError(error, text)).toBe(
      't:ws-members.last_member_billing_open'
    );
  });

  it('says when nobody confirmed the removal', () => {
    const unconfirmed = 't:ws-members.removal_unconfirmed';
    const describe = (error: unknown) =>
      describeWorkspaceAccessRemovalError(error, { ...text, unconfirmed });

    expect(describe(new TypeError('Failed to fetch'))).toBe(unconfirmed);
    expect(
      describe(new InternalApiError('Internal API request failed: 502', 502))
    ).toBe(unconfirmed);
    // An answer with a code or a refusal says more than that.
    expect(
      describe(new InternalApiError('Billing is unavailable', 503, 'BILLING'))
    ).toBe('Billing is unavailable');
    expect(describe(new InternalApiError('Forbidden', 403))).toBe('Forbidden');
    expect(describe(new Error('Broken'))).toBe('Broken');
  });

  it('falls back to the existing failure text for anything else', () => {
    expect(
      describeWorkspaceAccessRemovalError(
        new InternalApiError('Forbidden', 403),
        text
      )
    ).toBe('Forbidden');
    expect(
      describeWorkspaceAccessRemovalError(
        new InternalApiError('Nope', 409, 'toString'),
        text
      )
    ).toBe('Nope');
    expect(describeWorkspaceAccessRemovalError(new Error('Broken'), text)).toBe(
      'Broken'
    );
    expect(describeWorkspaceAccessRemovalError('oops', text)).toBe(
      't:common.error'
    );
  });
});

describe('describeWorkspaceAccessRoleSaveError', () => {
  it('translates the last-manager refusal of an access-level save', () => {
    const error = new InternalApiError(
      'At least one member must be able to manage members',
      409,
      'WORKSPACE_LAST_MANAGER'
    );

    expect(describeWorkspaceAccessRoleSaveError(error, text)).toBe(
      't:ws-members.last_manager_removal_refused'
    );
  });

  it('keeps the server text or fallback for other failures', () => {
    expect(
      describeWorkspaceAccessRoleSaveError(
        new InternalApiError(
          'The workspace creator cannot be removed',
          403,
          'WORKSPACE_CREATOR_PROTECTED'
        ),
        text
      )
    ).toBe('The workspace creator cannot be removed');
    expect(
      describeWorkspaceAccessRoleSaveError(
        new InternalApiError('Forbidden', 403),
        text
      )
    ).toBe('Forbidden');
    expect(describeWorkspaceAccessRoleSaveError('oops', text)).toBe(
      't:common.error'
    );
  });
});
