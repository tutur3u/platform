import type { ValReply } from '../../../../src/shared/val/actions';
import { call } from '../this-mac';

export async function valState<T>(name: 'val.catalogue' | 'val.keyState') {
  const result = await call(name);
  return result.ok ? (result.value as T | null) : null;
}

export async function requestVal(
  name:
    | 'val.verify'
    | 'val.enroll'
    | 'val.remove'
    | 'val.list'
    | 'val.review'
    | 'val.cancel',
  value: object
): Promise<ValReply> {
  const result = await call(name, value);
  if (result.ok) return result.value as ValReply;
  if (
    (name === 'val.review' || name === 'val.enroll') &&
    result.why !== 'not-allowed'
  )
    return { kind: 'uncertain' };
  return {
    kind:
      name === 'val.review' && result.why === 'not-allowed'
        ? 'not sent'
        : 'failed',
  };
}

export function errorFor(
  reply: ValReply,
  operation?: 'val.verify' | 'val.enroll' | 'val.remove' | 'val.list'
) {
  switch (reply.kind) {
    case 'refused':
      return `val.${reply.code}` as const;
    case 'not sent':
      return 'val.notSent';
    case 'uncertain':
      return operation === 'val.enroll' ? 'val.saveUnknown' : 'val.uncertain';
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
