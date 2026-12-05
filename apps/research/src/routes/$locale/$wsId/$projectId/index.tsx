import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/$locale/$wsId/$projectId/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/$locale/$wsId/$projectId/home', params });
  },
});
