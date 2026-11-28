import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Docs',
  description: 'Edit a doc in your Tuturuuu workspace.',
};

export default function DocumentIdLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
