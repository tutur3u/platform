export interface GrantMember {
  id: string;
  name: string | null;
  handle: string | null;
}

/**
 * Which balance a grant from the admin page lands in. Paid-tier members spend
 * from the workspace balance; FREE-tier members spend from their own
 * user-scoped balance, so a FREE workspace grant goes to a chosen member.
 * `missing` marks an explicitly requested member who is not a MEMBER of the
 * workspace: the page refuses it instead of falling back to the default.
 */
export type GrantTarget =
  | {
      kind: 'workspace';
      /**
       * A member was requested for a workspace that grants to its own
       * balance: the operator must clear it instead of the page silently
       * switching to a workspace grant.
       */
      memberConflict: boolean;
    }
  | {
      kind: 'member';
      members: GrantMember[];
      selected: GrantMember | null;
      missing: boolean;
    };

export function resolveGrantTarget(
  tier: string | null,
  options: {
    /** Search results (or the first page) of MEMBER-type members. */
    members: GrantMember[];
    /** The member id the operator asked for, if any. */
    requestedId: string | null;
    /** The requested member's lookup; null when not a MEMBER. */
    requested: GrantMember | null;
    /** The workspace creator, when the creator is a MEMBER. */
    creator: GrantMember | null;
  }
): GrantTarget {
  const { members, requestedId, requested, creator } = options;
  if (tier !== 'FREE') {
    return { kind: 'workspace', memberConflict: requestedId !== null };
  }
  const selected = requestedId ? requested : (creator ?? members[0] ?? null);
  const listed =
    selected && !members.some((member) => member.id === selected.id)
      ? [selected, ...members]
      : members;
  return {
    kind: 'member',
    members: listed,
    selected,
    missing: requestedId !== null && requested === null,
  };
}

export function memberLabel(member: GrantMember) {
  return member.name ?? member.handle ?? member.id;
}
