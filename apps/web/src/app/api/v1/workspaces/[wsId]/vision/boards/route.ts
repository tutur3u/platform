import { listBoards } from '@/lib/vision/boards';
import { visionRoute } from '@/lib/vision/http';

export const GET = visionRoute('read', 0, listBoards);
