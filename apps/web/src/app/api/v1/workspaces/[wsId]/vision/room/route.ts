import { visionRoute } from '@/lib/vision/http';
import { readRoom } from '@/lib/vision/photos';

export const GET = visionRoute('room', 0, readRoom);
