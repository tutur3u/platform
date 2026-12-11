'use client';

import { usePathname } from 'next/navigation';
import { TasksContentLoading } from '@/components/route-loading/tasks-content-loading';

/**
 * One loading boundary for every workspace page. It sits below the `[wsId]`
 * layout, so the sidebar and top bar stay mounted and only the content region
 * shows a skeleton shaped like the page being opened.
 */
export default function Loading() {
  return <TasksContentLoading pathname={usePathname()} />;
}
