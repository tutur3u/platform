export interface CreateReportUploadUrlPayload {
  filename: string;
  contentType: string;
  size: number;
}

export interface CreateReportUploadUrlResponse {
  signedUrl: string;
  token: string;
  path: string;
}

export interface CreateReportUploadUrlsPayload {
  files: CreateReportUploadUrlPayload[];
}

export interface CreateReportUploadUrlsResponse {
  uploads: CreateReportUploadUrlResponse[];
}

export interface DeleteReportUploadPathsPayload {
  paths: string[];
}

export interface DeleteReportUploadPathsResponse {
  ok: boolean;
}
