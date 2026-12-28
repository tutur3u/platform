'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getWorkspaceCoursePost,
  listWorkspaceCourseIndicators,
  listWorkspaceCourseMembers,
  saveWorkspaceCoursePostResults,
  type TeachGradebook,
  type TeachIndicatorValueChange,
  type TeachPostDetail,
  type TeachPostResult,
  type TeachPostResultChange,
  updateWorkspaceCourseIndicators,
} from '@tuturuuu/internal-api';
import { resolveUserFullName } from '@tuturuuu/utils/name-helper';

import { useRef } from 'react';

export interface Student {
  id: string;
  name: string;
}

export const gradebookKey = (wsId: string, courseId: string) =>
  ['teach-indicators', wsId, courseId] as const;
export const postsKey = (wsId: string, courseId: string) =>
  ['teach-posts', wsId, courseId] as const;
/** Every save of marks and feedback in a class, for the status line. */
export const markingKey = (courseId: string) =>
  ['teach-marking', courseId] as const;

/** The class list, without teachers and archived contacts. */
export function useStudents(wsId: string, courseId: string) {
  return useQuery({
    queryFn: () => listWorkspaceCourseMembers(wsId, courseId),
    queryKey: ['teach-course-members', wsId, courseId],
    select: ({ data }): Student[] =>
      data
        .filter((member) => member.role === 'STUDENT' && !member.archived)
        .map((member) => ({
          id: member.id,
          name: resolveUserFullName(member),
        })),
  });
}

export function useGradebook(wsId: string, courseId: string) {
  const queryClient = useQueryClient();
  const queryKey = gradebookKey(wsId, courseId);
  const query = useQuery({
    queryFn: () => listWorkspaceCourseIndicators(wsId, courseId),
    queryKey,
  });
  const { mutateAsync } = useMutation({
    mutationFn: (change: TeachIndicatorValueChange) =>
      updateWorkspaceCourseIndicators(wsId, courseId, [change]),
    mutationKey: markingKey(courseId),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: markingKey(courseId) }) === 1) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    // One at a time, so an older save never lands on top of a newer one.
    scope: { id: markingKey(courseId).join() },
  });

  /** Shows the change at once and saves it. */
  const save = (change: TeachIndicatorValueChange) => {
    void queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<TeachGradebook>(queryKey, (gradebook) => {
      if (!gradebook) return gradebook;
      const isSame = (mark: TeachIndicatorValueChange) =>
        mark.user_id === change.user_id &&
        mark.indicator_id === change.indicator_id;
      const before = gradebook.values.find(isSame);
      return {
        ...gradebook,
        values: [
          ...gradebook.values.filter((mark) => !isSame(mark)),
          { feedback: null, value: null, ...before, ...change },
        ],
      };
    });
    return mutateAsync(change);
  };

  return { query, save };
}

const NO_RESULT: Omit<TeachPostResult, 'user_id'> = {
  approval_status: 'PENDING',
  mark_version: null,
  homework_results: {},
  is_completed: false,
  notes: null,
};

export function resultOf(
  detail: TeachPostDetail | undefined,
  userId: string
): TeachPostResult {
  return (
    detail?.results.find((result) => result.user_id === userId) ?? {
      ...NO_RESULT,
      user_id: userId,
    }
  );
}

export function usePostMarking(wsId: string, courseId: string, postId: string) {
  const queryClient = useQueryClient();
  // Chain only saves made against the same optimistic row in this editor.
  const pending = useRef(
    new WeakMap<TeachPostResult, Promise<string | null>>()
  );
  const queryKey = [...postsKey(wsId, courseId), 'detail', postId] as const;
  const query = useQuery({
    queryFn: () => getWorkspaceCoursePost(wsId, courseId, postId),
    queryKey,
  });
  const displayed = query.data;
  const { mutateAsync, error: saveError } = useMutation({
    mutationFn: async ({
      change,
      previous,
    }: {
      change: TeachPostResultChange;
      previous?: Promise<string | null>;
    }) => {
      if (previous) change = { ...change, version: await previous };
      const response = await saveWorkspaceCoursePostResults(
        wsId,
        courseId,
        postId,
        [change]
      ).catch(async (error: unknown) => {
        if (
          error instanceof Error &&
          'status' in error &&
          error.status === 409
        ) {
          const refreshed = await queryClient.fetchQuery({
            queryKey,
            queryFn: () => getWorkspaceCoursePost(wsId, courseId, postId),
            staleTime: 0,
          });
          queryClient.setQueryData(queryKey, refreshed);
        }
        throw error;
      });
      queryClient.setQueryData<TeachPostDetail>(
        queryKey,
        (current) =>
          current && {
            ...current,
            results: current.results.map((row) =>
              row.user_id === change.user_id
                ? {
                    ...row,
                    mark_version: response.versions[row.user_id] ?? null,
                  }
                : row
            ),
          }
      );
      return response;
    },
    mutationKey: markingKey(courseId),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: markingKey(courseId) }) === 1) {
        void queryClient.invalidateQueries({
          queryKey: postsKey(wsId, courseId),
        });
      }
    },
    scope: { id: markingKey(courseId).join() },
  });

  /**
   * Shows the change at once and saves only what changed, so it never undoes
   * what a colleague or the student saved since the page loaded.
   */
  const save = (
    userId: string,
    change: Omit<TeachPostResultChange, 'user_id' | 'version'>
  ) => {
    void queryClient.cancelQueries({ queryKey });
    const detail = queryClient.getQueryData<TeachPostDetail>(queryKey);
    if (detail) {
      const before = resultOf(detail, userId);
      const next = {
        ...before,
        ...change,
        homework_results: {
          ...before.homework_results,
          ...change.homework_results,
        },
      };
      queryClient.setQueryData<TeachPostDetail>(queryKey, {
        ...detail,
        results: [
          ...detail.results.filter((result) => result.user_id !== userId),
          next,
        ],
      });
    }
    const shown = resultOf(displayed, userId);
    const operation = mutateAsync({
      change: { ...change, user_id: userId, version: shown.mark_version },
      previous: pending.current.get(shown),
    });
    const optimistic = resultOf(
      queryClient.getQueryData<TeachPostDetail>(queryKey),
      userId
    );
    const version = operation.then((result) => result.versions[userId] ?? null);
    pending.current.set(optimistic, version);
    pending.current.set(shown, version);
    void version.catch(() => {
      for (const row of [shown, optimistic]) {
        if (pending.current.get(row) === version) pending.current.delete(row);
      }
    });
    return operation;
  };

  const waiting = [query.error, saveError].some(
    (error) => error && 'code' in error && error.code === 'marking_pending'
  );
  return { query, save, waiting };
}
