import { createFileRoute, redirect } from '@tanstack/react-router';

/** Mind opens the personal workspace when no workspace is named. */
export const Route = createFileRoute('/mind/')({
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/mind/$wsId',
      params: { wsId: 'personal' },
      search,
    });
  },
});
