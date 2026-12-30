import { PHOTO } from '@tuturuuu/vision-core/board';
import { visionRoute } from '@/lib/vision/http';
import { putPhoto, readPhoto } from '@/lib/vision/photos';

export const GET = visionRoute('read', 0, readPhoto);

export const PUT = visionRoute('photo', PHOTO.bytes, putPhoto);
