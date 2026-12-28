import type { Messages } from '../../l10n';

export type Account = 'a' | 'b' | 'factor' | 'unsupported';
export type Workspace = 'personal' | 'team';
export type Item = { title: string; workspace: Workspace; when: string };
export type Scope = { account: Account; workspace: Workspace };
export type Reply =
  | { scope: Scope; items: Item[] }
  | { error: 'MEMBERSHIP_DENIED' | 'SESSION_INVALID' };
export type ReadTasks = (scope: Scope) => Promise<Reply>;

export function fictionalTasks(m: Messages): ReadTasks {
  return async (scope) => {
    const team: Item = {
      workspace: 'team',
      title:
        scope.account === 'a' ? m.previewSessionOpen : m.previewSessionOther,
      when: m.previewSessionToday,
    };
    const privateTask: Item = {
      workspace: 'personal',
      title: m.previewSessionPrivate,
      when: m.previewSessionUpcoming,
    };
    return {
      scope,
      items: scope.workspace === 'team' ? [team] : [team, privateTask],
    };
  };
}
