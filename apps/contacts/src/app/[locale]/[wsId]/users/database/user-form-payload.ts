import type { WorkspaceUserMutationPayload } from '@tuturuuu/internal-api/users';
import dayjs from 'dayjs';

export type UserFormValues = Omit<
  WorkspaceUserMutationPayload,
  'archived_until' | 'avatar_url' | 'birthday'
> & {
  archived_until?: Date;
  birthday?: Date;
};

export function toUserPayload(
  values: UserFormValues,
  avatarUrl: string | null
): WorkspaceUserMutationPayload {
  return {
    ...values,
    avatar_url: avatarUrl,
    birthday: values.birthday
      ? dayjs(values.birthday).format('YYYY/MM/DD')
      : null,
    archived_until: values.archived_until
      ? dayjs(values.archived_until).format('YYYY/MM/DD HH:mm:ss')
      : undefined,
  };
}

/** Keeps the changed fields and the archive state, which is saved as a pair. */
export function toChangedUserPayload(
  next: WorkspaceUserMutationPayload,
  loaded: WorkspaceUserMutationPayload
): WorkspaceUserMutationPayload {
  const changed: WorkspaceUserMutationPayload = Object.fromEntries(
    Object.entries(next).filter(
      ([field, value]) => value !== Reflect.get(loaded, field)
    )
  );
  return {
    ...changed,
    archived: next.archived,
    archived_until: next.archived_until,
  };
}
