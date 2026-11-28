import { createFileRoute, redirect } from '@tanstack/react-router';

/** Studio opens the personal workspace when no workspace is named. */
export const Route = createFileRoute('/studio/')({
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/studio/$wsId',
      params: { wsId: 'personal' },
      search,
    });
  },
});
