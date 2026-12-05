export type UploadStatus = {
  kind: 'progress' | 'success' | 'error';
  text: string;
};

const uploadStatusCopy = {
  en: {
    progress: (fileName: string) => `Uploading ${fileName}...`,
    limit: (size: string, available: string) =>
      'Storage limit exceeded: File size (' +
      size +
      ' MB) exceeds available space (' +
      available +
      ' MB)',
    success: 'Successfully uploaded file',
    failure: (detail?: string) =>
      'Failed to upload: ' + (detail ?? 'Unknown error'),
  },
  vi: {
    progress: (fileName: string) => `Đang tải ${fileName} lên...`,
    limit: (size: string, available: string) =>
      'Đã vượt giới hạn lưu trữ: Tệp có dung lượng ' +
      size +
      ' MB, nhưng chỉ còn ' +
      available +
      ' MB',
    success: 'Đã tải tệp lên thành công',
    failure: (detail?: string) =>
      'Không thể tải tệp lên: ' + (detail ?? 'Lỗi không xác định'),
  },
};

export function uploadStatusCopyFor(
  languageTag = globalThis.navigator?.language ?? 'en'
) {
  const language = languageTag.toLowerCase().split('-')[0];
  return uploadStatusCopy[language === 'vi' ? 'vi' : 'en'];
}
