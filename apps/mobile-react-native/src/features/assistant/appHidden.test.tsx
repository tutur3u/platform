import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useLiveCallMediaLifecycle } from './useLiveCallMediaLifecycle';

test('a system question over the app does not end the call when the host reports hiding itself', async () => {
  const appStateListeners: ((state: string) => void)[] = [];
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      appStateListeners.push(listener as (state: string) => void);
      return { remove: jest.fn() };
    });
  let hide: (() => void) | undefined;
  const subscribeAppHidden = (listener: () => void) => {
    hide = listener;
    return () => {
      hide = undefined;
    };
  };
  const onStopMicrophone = jest.fn();
  const onEndCall = jest.fn();

  await renderHook(() =>
    useLiveCallMediaLifecycle({
      subscribeAppHidden,
      scopeKey: 'u1:ws1',
      conversationId: 'c1',
      screenStatus: 'ready',
      connectionStatus: 'connected',
      phase: 'connected',
      offline: false,
      locale: 'en',
      isMicrophoneActive: true,
      isCameraActive: false,
      isScreenActive: false,
      screenShareRequiresMicrophone: false,
      blocked: false,
      onStopMicrophone,
      onEndCall,
    })
  );

  await act(async () => {
    for (const listener of appStateListeners) listener('background');
  });
  expect(onEndCall).not.toHaveBeenCalled();

  await act(async () => {
    hide?.();
  });
  expect(onStopMicrophone).toHaveBeenCalledTimes(1);
  expect(onEndCall).toHaveBeenCalledTimes(1);
});
