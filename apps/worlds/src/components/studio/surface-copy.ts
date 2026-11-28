import type { StudioSaveState } from './studio-state.ts';

export type SurfaceLocale = 'en' | 'vi';

export const studioCopy = {
  en: {
    title: 'Studio',
    revision: 'Draft r{revision}',
    bounds: 'Map',
    geometry: 'Object geometry',
    object: 'Object',
    empty: 'This world has no objects to edit.',
    x: 'X position',
    z: 'Z position',
    width: 'Width',
    depth: 'Depth',
    elevation: 'Elevation',
    xPlaceholder: 'e.g. 12.5',
    zPlaceholder: 'e.g. 8',
    widthPlaceholder: 'e.g. 4',
    depthPlaceholder: 'e.g. 3',
    elevationPlaceholder: 'e.g. 0',
    heading: 'Heading',
    save: 'Save draft',
    saving: 'Saving…',
    saved: 'Draft saved.',
    invalidNumbers:
      'Use finite numbers: width and depth above 0, elevation 0 or more.',
    outsideBounds: 'The object must stay inside the map.',
    invalidDraft:
      'The server rejected this draft. Check the values and try again.',
    saveFailed: 'Could not save the draft. Try again.',
    saveForbidden: 'You do not have permission to edit this world.',
    stale:
      'A newer draft (r{revision}) was saved elsewhere. Load it before editing again.',
    loadLatest: 'Load latest draft',
    generationTitle: 'Generate with AI',
    promptLabel: 'Describe the world',
    promptPlaceholder: 'A festival hall with a central stage and 12 booths',
    promptTooLong: 'Keep the description under {max} characters.',
    promptRequired: 'Describe the world to generate it.',
    attachmentLabel: 'Reference file',
    attachmentHint: 'PNG image or UTF-8 text, up to {size} MB.',
    attachmentChoose: 'Choose file',
    attachmentRemove: 'Remove',
    attachmentType: 'Attach a PNG image or a UTF-8 text file.',
    attachmentSize: 'The file must be between 1 byte and {size} MB.',
    attachmentEncoding: 'The text file is not valid UTF-8.',
    credits: 'Credits',
    creditsCost:
      'Reserves {cost} of your {remaining} credits once per request.',
    creditsShort: 'Not enough credits for this generation.',
    generate: 'Generate draft',
    dispatching: 'Sending…',
    running: 'Generating draft…',
    failedProvider: 'The generator failed. Try again.',
    failedOutput:
      'The generator returned an invalid world. Try a clearer description.',
    failedInput: 'The reference file is no longer available. Attach it again.',
    failedExpired: 'Generation took too long. Try again.',
    failedUnavailable: 'Generation is unavailable right now.',
    cancelled: 'Generation was cancelled.',
    previewTitle: 'Preview',
    previewSummary:
      '{objects} objects, {spawns} spawn points on a {width} × {depth} map.',
    applyPreview: 'Apply to draft',
    discardPreview: 'Discard',
    hostingTitle: 'Publishing',
    hostingBody:
      'Published worlds are served from {host} or a verified custom domain, never on the tuturuuu.com apex. Sign-in and cookies stay host-isolated, and open rooms keep the revision they joined.',
    hostingDefault: 'your-world.worlds.tuturuuu.com',
    customDomains: 'Verified custom domains',
  },
  vi: {
    title: 'Studio',
    revision: 'Bản nháp r{revision}',
    bounds: 'Bản đồ',
    geometry: 'Hình học đối tượng',
    object: 'Đối tượng',
    empty: 'Thế giới này không có đối tượng nào để chỉnh sửa.',
    x: 'Vị trí X',
    z: 'Vị trí Z',
    width: 'Chiều rộng',
    depth: 'Chiều sâu',
    elevation: 'Độ cao',
    xPlaceholder: 'vd. 12,5',
    zPlaceholder: 'vd. 8',
    widthPlaceholder: 'vd. 4',
    depthPlaceholder: 'vd. 3',
    elevationPlaceholder: 'vd. 0',
    heading: 'Hướng',
    save: 'Lưu bản nháp',
    saving: 'Đang lưu…',
    saved: 'Đã lưu bản nháp.',
    invalidNumbers:
      'Dùng số hữu hạn: chiều rộng và chiều sâu lớn hơn 0, độ cao từ 0 trở lên.',
    outsideBounds: 'Đối tượng phải nằm trong bản đồ.',
    invalidDraft:
      'Máy chủ từ chối bản nháp này. Hãy kiểm tra giá trị và thử lại.',
    saveFailed: 'Không thể lưu bản nháp. Hãy thử lại.',
    saveForbidden: 'Bạn không có quyền chỉnh sửa thế giới này.',
    stale:
      'Một bản nháp mới hơn (r{revision}) đã được lưu ở nơi khác. Hãy tải bản đó trước khi chỉnh sửa tiếp.',
    loadLatest: 'Tải bản nháp mới nhất',
    generationTitle: 'Tạo bằng AI',
    promptLabel: 'Mô tả thế giới',
    promptPlaceholder:
      'Một hội trường lễ hội có sân khấu ở giữa và 12 gian hàng',
    promptTooLong: 'Hãy giữ mô tả dưới {max} ký tự.',
    promptRequired: 'Hãy mô tả thế giới để tạo.',
    attachmentLabel: 'Tệp tham khảo',
    attachmentHint: 'Ảnh PNG hoặc văn bản UTF-8, tối đa {size} MB.',
    attachmentChoose: 'Chọn tệp',
    attachmentRemove: 'Gỡ',
    attachmentType: 'Hãy đính kèm ảnh PNG hoặc tệp văn bản UTF-8.',
    attachmentSize: 'Tệp phải từ 1 byte đến {size} MB.',
    attachmentEncoding: 'Tệp văn bản không phải UTF-8 hợp lệ.',
    credits: 'Tín dụng',
    creditsCost:
      'Giữ {cost} trên {remaining} tín dụng của bạn, một lần cho mỗi yêu cầu.',
    creditsShort: 'Không đủ tín dụng cho lần tạo này.',
    generate: 'Tạo bản nháp',
    dispatching: 'Đang gửi…',
    running: 'Đang tạo bản nháp…',
    failedProvider: 'Trình tạo gặp lỗi. Hãy thử lại.',
    failedOutput: 'Trình tạo trả về thế giới không hợp lệ. Hãy mô tả rõ hơn.',
    failedInput: 'Tệp tham khảo không còn khả dụng. Hãy đính kèm lại.',
    failedExpired: 'Quá trình tạo mất quá nhiều thời gian. Hãy thử lại.',
    failedUnavailable: 'Hiện chưa thể tạo thế giới.',
    cancelled: 'Đã hủy quá trình tạo.',
    previewTitle: 'Xem trước',
    previewSummary:
      '{objects} đối tượng, {spawns} điểm xuất hiện trên bản đồ {width} × {depth}.',
    applyPreview: 'Áp dụng vào bản nháp',
    discardPreview: 'Bỏ qua',
    hostingTitle: 'Xuất bản',
    hostingBody:
      'Thế giới đã xuất bản được phục vụ từ {host} hoặc tên miền riêng đã xác minh, không bao giờ trên tên miền gốc tuturuuu.com. Đăng nhập và cookie được tách biệt theo máy chủ, và các phòng đang mở giữ nguyên phiên bản lúc tham gia.',
    hostingDefault: 'the-gioi-cua-ban.worlds.tuturuuu.com',
    customDomains: 'Tên miền riêng đã xác minh',
  },
} as const satisfies Record<SurfaceLocale, Record<string, string>>;

export type StudioCopy = { [K in keyof (typeof studioCopy)['en']]: string };

export function resolveStudioCopy(
  locale: SurfaceLocale,
  overrides?: Partial<StudioCopy>
): StudioCopy {
  return { ...studioCopy[locale], ...overrides };
}

/** Replaces `{name}` tokens; unknown tokens stay visible. */
export function fill(
  template: string,
  values: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (token, name: string) =>
    name in values ? String(values[name]) : token
  );
}

const saveMessages = {
  saved: 'saved',
  invalid: 'invalidDraft',
  unavailable: 'saveFailed',
  forbidden: 'saveForbidden',
} as const satisfies Partial<Record<StudioSaveState['kind'], keyof StudioCopy>>;

/** The copy key describing a settled save, or null while idle or pending. */
export function saveMessageKey(state: StudioSaveState) {
  return state.kind in saveMessages
    ? saveMessages[state.kind as keyof typeof saveMessages]
    : null;
}
