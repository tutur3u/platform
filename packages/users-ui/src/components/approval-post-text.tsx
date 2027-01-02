'use client';

import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
} from 'react';

type PostTextProps = { text: string; content: unknown; wsId: string };

const PostTextContext = createContext<ComponentType<PostTextProps> | null>(
  null
);

/**
 * Gives the approval screens the app's own view of formatted post text, so
 * approvers see the same images and videos as families.
 */
export const ApprovalPostTextProvider = PostTextContext.Provider;

/** A post text with its formatting, or `children` when it has none. */
export function ApprovalPostText({
  children,
  content,
  text,
  wsId,
}: {
  children: ReactNode;
  content: unknown;
  text: string | null | undefined;
  wsId: string;
}) {
  const View = useContext(PostTextContext);
  return View && content ? (
    <View content={content} text={text ?? ''} wsId={wsId} />
  ) : (
    children
  );
}
