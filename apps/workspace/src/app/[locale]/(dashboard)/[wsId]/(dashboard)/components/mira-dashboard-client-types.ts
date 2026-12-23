import type { ReactNode } from 'react';

export interface MiraDashboardClientProps {
  currentUser: {
    avatar_url?: string | null;
    display_name?: string | null;
    email?: string | null;
    full_name?: string | null;
    id: string;
  };
  initialAssistantName: string;
  /** Sits above the chat and takes its own room. */
  notice?: ReactNode;
  wsId: string;
}
