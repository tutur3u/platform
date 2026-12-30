import { MAX_VISION_BOARD_REQUEST_BYTES } from '@tuturuuu/utils/vision-request-policy';
import { putBoard, readOneBoard } from '@/lib/vision/boards';
import { visionRoute } from '@/lib/vision/http';

export const GET = visionRoute('read', 0, readOneBoard);

export const PUT = visionRoute(
  'board',
  MAX_VISION_BOARD_REQUEST_BYTES,
  putBoard
);
