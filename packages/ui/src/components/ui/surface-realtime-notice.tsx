'use client';

import { Button } from './button';

export function SurfaceRealtimeNotice({
  message,
  reload,
}: {
  message: string;
  reload: string;
}) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <span>{message}</span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => window.location.reload()}
      >
        {reload}
      </Button>
    </div>
  );
}
