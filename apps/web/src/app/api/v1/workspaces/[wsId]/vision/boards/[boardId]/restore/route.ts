import { stepBoard } from '@/lib/vision/boards';
import { visionRoute } from '@/lib/vision/http';

export const POST = visionRoute<{ wsId: string; boardId: string }>(
  'board',
  1_000,
  (context) => stepBoard(context, 'restore')
);
