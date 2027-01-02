'use client';

import { useRouter } from 'next/navigation';
import type { SharedTaskResponse } from '@/app/api/v1/shared/tasks/[shareCode]/response';
import { SharedTaskReadOnlyContent } from './read-only-content';

interface SharedTaskContentProps {
  response: SharedTaskResponse;
}

/** A task link shows the task for reading, whatever the person may change. */
export default function SharedTaskContent({
  response,
}: SharedTaskContentProps) {
  const router = useRouter();
  return (
    <SharedTaskReadOnlyContent
      response={response}
      onClose={() => router.push('/')}
    />
  );
}
