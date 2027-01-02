// The native WebView has no Jest implementation; tests drive its props.
jest.mock('react-native-webview', () => {
  const { View } = jest.requireActual('react-native');
  return { WebView: (props: object) => <View {...props} /> };
});
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
}));

// The camera, files and microphone of a phone; tests say what they give.
jest.mock('expo-image-picker', () => ({
  VideoExportPreset: {
    Passthrough: 'original',
    H264_640x480: 'small',
    H264_960x540: 'medium',
  },
  UIImagePickerPreferredAssetRepresentationMode: {},
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: class {
    size = 1000;
  },
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-audio', () => ({
  AudioQuality: {},
  IOSOutputFormat: {},
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioPlayer: jest.fn(() => ({})),
  useAudioPlayerStatus: jest.fn(() => ({ currentTime: 0, playing: false })),
  useAudioRecorder: jest.fn(),
}));
