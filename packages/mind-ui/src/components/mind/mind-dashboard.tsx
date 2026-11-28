'use client';

import { MindDashboardView } from './mind-dashboard-view';
import {
  useMindDashboardModel,
  type MindDashboardProps,
} from './use-mind-dashboard-model';

export function MindDashboard(props: MindDashboardProps) {
  const model = useMindDashboardModel(props);
  return <MindDashboardView {...model} />;
}
