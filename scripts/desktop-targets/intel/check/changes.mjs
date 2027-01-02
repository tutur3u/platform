// The public update list offers the app for Apple silicon only, so the Intel
// app neither reads it nor updates itself, and its menu says where new versions
// are. Each text on the left stands exactly once in its file.
const LABEL = `ownItems = () => [
    {
      label:
        appLanguage() === 'vi'
          ? 'Bản cho Mac Intel chưa tự cập nhật · Tải bản mới tại tuturuuu.com/download'
          : 'This Intel app does not update itself · Get new versions at tuturuuu.com/download',
      enabled: false,
    },
  ];`;

export const INTEL_CHANGES = {
  'src/main/updates/start.ts': [
    [
      '  host.privateUpdates(host.isPlain, privateHost);\n',
      `  host.privateUpdates(host.isPlain, privateHost);\n  ${LABEL}\n`,
    ],
    [
      "  if (channel !== 'stable' && channel !== 'nightly') return;\n",
      "  if (process.arch === 'x64') return;\n  if (channel !== 'stable' && channel !== 'nightly') return;\n",
    ],
  ],
};
