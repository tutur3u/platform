import type { ValReply } from '../../../../src/shared/val/actions';
import { call } from '../this-mac';

export async function valState<T>(name: 'val.catalogue' | 'val.keyState') {
  const result = await call(name);
  return result.ok ? (result.value as T | null) : null;
}

export type ValRequest = `val.${
  | ('verify' | 'enroll' | 'remove')
  | ('list' | 'use' | 'rename')}`;

export async function requestVal(
  name: ValRequest,
  value: object
): Promise<ValReply> {
  const result = await call(name, value, 'unknown');
  if (result.ok) return result.value as ValReply;
  return {
    kind:
      name === 'val.enroll' && result.why === 'unknown'
        ? 'uncertain'
        : 'failed',
  };
}

export function errorFor(
  reply: ValReply,
  operation?: ValRequest
) {
  switch (reply.kind) {
    case 'refused':
      return `val.${reply.code}` as const;
    case 'not sent':
      return operation === 'val.list' ? 'val.checkNotSent' : 'val.notSent';
    case 'already-saved':
      return 'aiModels.key_already_saved';
    case 'name-taken':
      return 'aiModels.invalid_key_label';
    case 'uncertain':
      return operation === 'val.enroll' ? 'val.saveUnknown' : 'val.uncertain';
    case 'save-engine':
      return 'val.saveEngine';
    case 'save-backups':
      return 'val.saveBackups';
    case 'save-changed':
      return 'val.saveChanged';
    case 'save-keychain':
      return 'val.saveKeychain';
    case 'remove-failed':
      return 'val.removeFailed';
    case 'key-error':
      return 'val.damaged';
    case 'failed':
      return operation === 'val.enroll' ? 'val.saveFailed' : 'val.error';
    default:
      return null;
  }
}
