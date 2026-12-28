import { createFileRoute, notFound } from '@tanstack/react-router';

export const Route = createFileRoute('/labs/request-access')({
  beforeLoad: () => {
    throw notFound();
  },
});
