'use client';

import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { useEffect, useRef } from 'react';

/**
 * Why a form was not saved, beside the button that was pressed. A long form
 * can be scrolled away from it, so it comes into view when it appears.
 */
export function FormError({ message }: { message: string | null }) {
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) alert.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);
  if (!message) return null;
  return (
    <Alert ref={alert} variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
