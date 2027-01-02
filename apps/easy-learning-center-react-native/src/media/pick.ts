import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import type { FileAsk, PickedFile } from '../data/hand-in';

/** The chosen files, `off` without permission, `failed` when it broke. */
export type Picked = PickedFile[] | 'off' | 'failed';

/** Phones that do not name a file's type still name the file. */
const typesByName: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
};

const sizeOf = (uri: string) => new File(uri).size ?? 0;

export const pickedFile = (
  uri: string,
  type: string | undefined,
  seconds: number | null = null
): PickedFile => {
  const named = uri.split('?')[0]?.split('.').at(-1)?.toLowerCase() ?? '';
  const known = type === 'image/jpg' ? 'image/jpeg' : type;
  return {
    uri,
    type: known ?? typesByName[named] ?? '',
    size: sizeOf(uri),
    seconds,
  };
};

const ofAsset = ({ duration, mimeType, uri }: ImagePicker.ImagePickerAsset) =>
  pickedFile(uri, mimeType, duration ? Math.round(duration / 1000) : null);

const photo: ImagePicker.ImagePickerOptions = {
  mediaTypes: 'images',
  // Anything below 1 makes a JPEG of an iPhone's HEIC photo.
  quality: 0.8,
};
const { VideoExportPreset } = ImagePicker;

/**
 * An iPhone's own format is large, and not every computer plays it. Two busy
 * minutes stay under 100 MB at 960x540, but three do not.
 */
const exportOf = ({ minutes, types }: FileAsk) => {
  // Every export is an MP4, so a question for MOV alone takes the original.
  if (!types.includes('video/mp4')) return VideoExportPreset.Passthrough;
  return (minutes ?? 1) > 2
    ? VideoExportPreset.H264_640x480
    : VideoExportPreset.H264_960x540;
};
const video = (ask: FileAsk): ImagePicker.ImagePickerOptions => ({
  mediaTypes: 'videos',
  videoExportPreset: exportOf(ask),
});

async function run(
  pick: () => Promise<ImagePicker.ImagePickerResult | 'off'>
): Promise<Picked> {
  try {
    const result = await pick();
    if (result === 'off') return result;
    return result.canceled ? [] : result.assets.map(ofAsset);
  } catch {
    return 'failed';
  }
}

const camera = (options: ImagePicker.ImagePickerOptions) =>
  run(async () => {
    const { granted } = await ImagePicker.requestCameraPermissionsAsync();
    return granted ? ImagePicker.launchCameraAsync(options) : 'off';
  });
/** The system's own picker shows the app only what the parent chooses. */
const library = (options: ImagePicker.ImagePickerOptions, limit: number) =>
  run(() =>
    ImagePicker.launchImageLibraryAsync({
      ...options,
      allowsMultipleSelection: limit > 1,
      orderedSelection: limit > 1,
      selectionLimit: limit,
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    })
  );

export const takePhoto = () => camera(photo);
export const choosePhotos = (limit: number) => library(photo, limit);
export const takeVideo = (ask: FileAsk) =>
  camera({ ...video(ask), videoMaxDuration: (ask.minutes ?? 1) * 60 });
export const chooseVideos = (limit: number, ask: FileAsk) =>
  library(video(ask), limit);

export async function choosePdfs(limit: number): Promise<Picked> {
  try {
    const { assets } = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      multiple: limit > 1,
      copyToCacheDirectory: true,
    });
    return (assets ?? []).map(({ mimeType, uri }) => pickedFile(uri, mimeType));
  } catch {
    return 'failed';
  }
}
