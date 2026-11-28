'use client';

import { exchangeWikiShareLink } from '@tuturuuu/internal-api/wiki';
import { useRef, useState } from 'react';

export function WikiShareEntry({
  locale,
  opening,
  unavailable,
}: {
  locale: string;
  opening: string;
  unavailable: string;
}) {
  const started = useRef(false);
  const [status, setStatus] = useState<'opening' | 'unavailable' | null>(null);

  async function openLink() {
    try {
      const token = window.location.hash.slice(1);
      // Remove the capability before doing any asynchronous work.
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname
      );
      if (!/^[A-Za-z0-9_-]{62}$/.test(token)) {
        setStatus('unavailable');
        return;
      }
      setStatus('opening');
      const href = await exchangeWikiShareLink(
        token,
        locale,
        window.location.origin
      );
      const prefix = `/${locale}/wiki/p/`;
      if (
        href?.startsWith(prefix) &&
        /^[a-f0-9-]{36}$/.test(href.slice(prefix.length))
      ) {
        window.location.replace(href);
        return;
      }
    } catch {
      // Keep the capability and transport errors out of client logging.
    }
    setStatus('unavailable');
  }

  return (
    <p
      className="text-muted-foreground"
      ref={(node) => {
        if (!node || started.current) return;
        started.current = true;
        void openLink();
      }}
      role="status"
    >
      {status === 'opening'
        ? opening
        : status === 'unavailable'
          ? unavailable
          : null}
    </p>
  );
}
