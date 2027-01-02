import { act, fireEvent, screen } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { AppState } from 'react-native';
import { useAudioRecorder } from 'expo-audio';
import {
  type FileAsk,
  type HandInStanding,
  handInStatus,
  parseHandIn,
  refusalOf,
} from '../src/data/hand-in';
import { parseClassDay } from '../src/data/class-day';
import type { HomeworkWrites } from '../src/state/homework-work';
import { HomeworkWork } from '../src/state/homework-work';
import {
  ApiError,
  NOTICES_PATH,
  NOTICES_READ_PATH,
  ParentApi,
} from '../src/data/parent-api';
import { uploadFile } from '../src/data/upload';
import { chooseVideos } from '../src/media/pick';
import {
  childA,
  childPath,
  classDayJson,
  FakeAuth,
  FakeBackend,
  handInDailyId,
  handInDailyJson,
  json,
  measureTabs,
  noticesJson,
  parent,
  questionIds,
  renderApp,
  reportsJson,
  reportsPath,
  status,
  twoChildren,
} from './fakes';

jest.mock('../src/data/upload', () => ({
  ...jest.requireActual('../src/data/upload'),
  uploadFile: jest.fn(async () => {}),
}));

const { speak, write } = questionIds;
const dayPath = `${childPath(childA)}/daily/${handInDailyId}`;
const fileId = (n: number) =>
  `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`;
const photo = (uri = 'file:///photo.jpg', mimeType = 'image/jpeg') => ({
  canceled: false as const,
  assets: [{ uri, mimeType, width: 1, height: 1 }],
});
const shoot = jest.mocked(ImagePicker.launchCameraAsync);
const choose = jest.mocked(ImagePicker.launchImageLibraryAsync);
const upload = jest.mocked(uploadFile);

/** A center that keeps what it is sent, as the real one does. */
function center(day = classDayJson()) {
  const backend = twoChildren();
  let count = 0;
  const bodies = (path: string) =>
    backend.requests
      .filter((request) => request.path === path)
      .map(({ init }) => JSON.parse(String(init.body)));
  Object.assign(backend.routes, {
    [reportsPath(childA)]: () =>
      json({ ...reportsJson(childA), daily: [handInDailyJson()] }),
    [dayPath]: () => json(day),
    [`${dayPath}/files`]: () => {
      const id = fileId(++count);
      backend.routes[`${dayPath}/files/${id}`] = () =>
        json({ id, url: `https://files.example.test/${id}` });
      return json(
        {
          id,
          signedUrl: 'https://files.example.test/put',
          token: 'synthetic',
          contentType: 'image/jpeg',
        },
        201
      );
    },
    [`${dayPath}/homework`]: () => {
      const { submit, version } = bodies(`${dayPath}/homework`).at(-1);
      return json({
        version: version + 1,
        submittedAt: submit ? '2026-01-05T12:00:00Z' : null,
      });
    },
  });
  return { backend, saves: () => bodies(`${dayPath}/homework`), bodies };
}

async function openHomework(backend: FakeBackend) {
  await renderApp({ auth: new FakeAuth(parent), backend });
  await fireEvent.press(await screen.findByTestId('reports-daily'));
  await fireEvent.press(await screen.findByTestId(`daily-${handInDailyId}`));
  await fireEvent.press(await screen.findByTestId('homework-0'));
  await screen.findByTestId('homeworkPage');
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const settle = (ms = 2000) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  jest.useFakeTimers();
  for (const mock of [shoot, choose, upload]) mock.mockReset();
  upload.mockResolvedValue(undefined);
});
afterEach(() => jest.useRealTimers());

describe('handing homework in', () => {
  test('a parent reads the instructions, adds each part and hands it in', async () => {
    const { backend, saves, bodies } = center();
    await openHomework(backend);
    for (const text of ['Write neatly.', '1. Write', 'Page 3', '2. Speak']) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
    expect(screen.getByText('Photos: 1 to 2')).toBeOnTheScreen();
    expect(
      screen.getByText('Recordings: up to 1 · up to 10 minutes each')
    ).toBeOnTheScreen();
    expect(screen.getByText('Not handed in')).toBeOnTheScreen();
    expect(screen.getByTestId('handInHint')).toHaveTextContent(
      'Still missing: 1 photo(s) for question 1, the written answer to question 2. What you add is saved as you go.'
    );
    expect(screen.getByTestId('handIn')).toBeDisabled();

    shoot.mockResolvedValue(photo());
    await press('takePhoto');
    await settle();
    expect(bodies(`${dayPath}/files`)).toEqual([
      {
        itemId: write,
        kind: 'image',
        type: 'image/jpeg',
        size: 1000,
        seconds: null,
      },
    ]);
    expect(upload.mock.calls[0]?.slice(0, 2)).toEqual([
      'file:///photo.jpg',
      {
        id: fileId(1),
        url: 'https://files.example.test/put',
        headers: {
          'Content-Type': 'image/jpeg',
          Authorization: 'Bearer synthetic',
        },
      },
    ]);
    await fireEvent.changeText(screen.getByTestId('text-2'), ' We swam. ');
    await settle();
    const answers = {
      [write]: { files: [fileId(1)], text: '' },
      [speak]: { files: [], text: 'We swam.' },
    };
    expect(saves().at(-1)).toEqual({ version: 1, answers, submit: false });

    await press('handIn');
    await settle();
    expect(saves().at(-1)).toEqual({ version: 2, answers, submit: true });
    // At the top, and where the button was.
    expect(screen.getAllByText(/^Handed in Jan 5/)).toHaveLength(2);
    expect(screen.getByTestId('handedIn')).toBeOnTheScreen();
    expect(screen.queryByTestId('handIn')).toBeNull();

    // Until the work is returned, it can be handed in again.
    await press('removeFile');
    expect(screen.getByTestId('handInHint')).toHaveTextContent(
      'Your changes are not handed in yet. Still missing: 1 photo(s) for question 1.'
    );
    await press('closePage');
    await press('closePage');
    expect(screen.getByLabelText(/Handed in$/)).toBeOnTheScreen();
  });

  test('work that was begun continues, on this phone or another', async () => {
    const file = {
      id: fileId(9),
      itemId: write,
      kind: 'image',
      seconds: null,
      url: 'https://files.example.test/9',
    };
    const { backend } = center(
      classDayJson({
        version: 4,
        draft: {
          [write]: { files: [file.id], text: '' },
          [speak]: { files: [], text: 'Begun' },
        },
        files: [file],
      })
    );
    await openHomework(backend);
    expect(screen.getByDisplayValue('Begun')).toBeOnTheScreen();
    expect(screen.getByTestId('file-image')).toBeOnTheScreen();
    expect(screen.getByTestId('handIn')).toBeEnabled();
  });

  test('coming back from the camera keeps the page as it was', async () => {
    const { backend } = center();
    const change = jest.mocked(AppState.addEventListener);
    change.mockClear();
    await openHomework(backend);
    await fireEvent.changeText(screen.getByTestId('text-2'), 'Half a word');
    const before = backend.requests.length;
    await act(async () => {
      for (const [, listener] of change.mock.calls) {
        listener('background');
        listener('active');
      }
    });
    expect(screen.getByDisplayValue('Half a word')).toBeOnTheScreen();
    expect(
      backend.requests.slice(before).map(({ path }) => path)
    ).not.toContain(reportsPath(childA));
  });

  test('a file that does not get through stays until it is sent again', async () => {
    const { backend } = center();
    await openHomework(backend);
    upload.mockRejectedValueOnce(new ApiError('offline'));
    choose.mockResolvedValue(photo());
    await press('choosePhotos');
    await settle();
    expect(screen.getByText('Not sent')).toBeOnTheScreen();
    expect(screen.getByTestId('handIn')).toBeDisabled();
    await press('retryFile');
    await settle();
    expect(screen.queryByText('Not sent')).toBeNull();
    expect(screen.getByText('Photos: 1 to 2 · 1 added')).toBeOnTheScreen();
  });

  test('pages stay in the order they were chosen, whichever arrives first', async () => {
    const { backend, saves } = center();
    await openHomework(backend);
    let arrive = () => {};
    upload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          arrive = resolve;
        })
    );
    const first = photo('file:///first.jpg');
    const { assets } = photo('file:///second.jpg');
    choose.mockResolvedValue({
      ...first,
      assets: [...first.assets, ...assets],
    });
    await press('choosePhotos');
    await settle();
    expect(saves().at(-1).answers[write].files).toEqual([fileId(2)]);
    arrive();
    await settle();
    expect(saves().at(-1).answers[write].files).toEqual([fileId(1), fileId(2)]);
  });

  test('says why a file or the camera cannot be used', async () => {
    const { backend } = center();
    await openHomework(backend);
    choose.mockResolvedValue(photo('file:///photo.webp', 'image/webp'));
    await press('choosePhotos');
    expect(
      await screen.findByText(
        'That file type is not accepted here. Accepted: JPG, PNG.'
      )
    ).toBeOnTheScreen();
    expect(upload).not.toHaveBeenCalled();
    jest
      .mocked(ImagePicker.requestCameraPermissionsAsync)
      .mockResolvedValueOnce({ granted: false } as never);
    await press('takePhoto');
    expect(await screen.findByText(/may not use the camera/)).toBeOnTheScreen();
    shoot.mockRejectedValue(new Error('no camera'));
    await press('takePhoto');
    expect(await screen.findByText(/did not work/)).toBeOnTheScreen();
  });

  test('a change made elsewhere is loaded, not overwritten', async () => {
    const day = classDayJson();
    const { backend } = center(day);
    await openHomework(backend);
    backend.routes[`${dayPath}/homework`] = () => status(409);
    await fireEvent.changeText(screen.getByTestId('text-2'), 'Mine');
    await settle();
    expect(screen.getByText(/changed by the teacher/)).toBeOnTheScreen();
    expect(screen.queryByTestId('handIn')).toBeNull();
    day.day.version = 7;
    day.day.draft = { [speak]: { files: [], text: 'Theirs' } };
    await press('loadAgain');
    expect(await screen.findByDisplayValue('Theirs')).toBeOnTheScreen();
  });

  test('a recording is kept with its length, or thrown away', async () => {
    const recorder = {
      currentTime: 0,
      isRecording: false,
      uri: 'file:///voice.m4a',
      prepareToRecordAsync: jest.fn(async () => {}),
      record: jest.fn(() => {
        recorder.isRecording = true;
      }),
      stop: jest.fn(async () => {
        recorder.isRecording = false;
      }),
    };
    jest.mocked(useAudioRecorder).mockReturnValue(recorder as never);
    const { backend, bodies } = center();
    await openHomework(backend);
    await press('recordAudio');
    await settle(100);
    await press('cancelRecording');
    await settle(100);
    expect(screen.queryByTestId('recorder')).toBeNull();
    expect(bodies(`${dayPath}/files`)).toEqual([]);

    // A microphone that never opens can still be given up.
    recorder.prepareToRecordAsync.mockReturnValueOnce(new Promise(() => {}));
    recorder.stop.mockReturnValueOnce(new Promise(() => {}));
    await press('recordAudio');
    await settle(100);
    expect(screen.getByTestId('stopRecording')).toBeDisabled();
    await press('cancelRecording');
    expect(screen.queryByTestId('recorder')).toBeNull();

    await press('recordAudio');
    await settle(100);
    recorder.currentTime = 65.2;
    await settle(600);
    expect(screen.getByText('Recording 1:05')).toBeOnTheScreen();
    // Full: it stops by itself.
    recorder.currentTime = 600;
    await settle();
    expect(bodies(`${dayPath}/files`)).toEqual([
      expect.objectContaining({
        itemId: speak,
        kind: 'audio',
        type: 'audio/mp4',
        seconds: 600,
      }),
    ]);
    expect(screen.queryByTestId('recordAudio')).toBeNull();
  });

  test('a day that cannot be read can be tried again', async () => {
    const { backend } = center();
    const day = backend.routes[dayPath];
    backend.routes[dayPath] = () => status(503);
    await renderApp({ auth: new FakeAuth(parent), backend });
    await fireEvent.press(await screen.findByTestId('reports-daily'));
    await fireEvent.press(await screen.findByTestId(`daily-${handInDailyId}`));
    // The words of the lesson came with the list.
    expect(screen.getByText('Read a story about a farm.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('homework-0'));
    expect(await screen.findByText(/unavailable right now/)).toBeOnTheScreen();
    if (day) backend.routes[dayPath] = day;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('homeworkPage')).toBeOnTheScreen();
  });

  test('a file goes on sending after the page is left', async () => {
    const { backend, saves } = center();
    await openHomework(backend);
    let done = () => {};
    upload.mockImplementation(
      () =>
        new Promise((resolve) => {
          done = resolve;
        })
    );
    shoot.mockResolvedValue(photo());
    await press('takePhoto');
    await settle(100);
    await press('closePage');
    await measureTabs();
    await press('tab-grades');
    done();
    await settle();
    expect(saves().at(-1).answers).toEqual({
      [write]: { files: [fileId(1)], text: '' },
    });
  });
});

describe('homework that was returned', () => {
  const image = {
    id: fileId(9),
    itemId: write,
    kind: 'image',
    seconds: null,
    url: 'https://files.example.test/9',
  };
  const answers = {
    [write]: { files: [image.id], text: '' },
    [speak]: { files: [], text: 'We swam' },
  };
  const submittedAt = '2026-01-05T12:00:00Z';
  const returnedAt = '2026-01-06T12:00:00Z';
  const passed = { passed: true, score: 9, comment: 'Lovely' };
  const redo = { passed: false, score: null, comment: 'Add a verb' };
  const returned = (change: object = {}) =>
    center(
      classDayJson({
        version: 3,
        answers,
        submittedAt,
        returnedAt,
        review: { [write]: passed, [speak]: redo },
        files: [image],
        ...change,
      })
    );
  const day = (more: object) => () =>
    json({ ...reportsJson(childA), daily: [handInDailyJson(more)] });

  test('only what did not pass is done again', async () => {
    const { backend, saves } = returned();
    backend.routes[reportsPath(childA)] = day({
      submittedAt,
      returnedAt,
      redo: true,
    });
    await openHomework(backend);
    expect(screen.getByText(/^Do again, returned Jan 6/)).toBeOnTheScreen();
    expect(screen.getByText('Mark: 9')).toBeOnTheScreen();
    expect(screen.getByText('Teacher’s comment: Lovely')).toBeOnTheScreen();
    expect(screen.getByText('Teacher’s comment: Add a verb')).toBeOnTheScreen();
    // The question that passed can be read, not changed.
    expect(screen.getByTestId('file-image')).toBeOnTheScreen();
    expect(screen.queryByTestId('removeFile')).toBeNull();
    expect(screen.queryByTestId('takePhoto')).toBeNull();
    expect(screen.getByTestId('handInHint')).toHaveTextContent(
      'Improve the questions marked “Do again”, then hand in again.'
    );
    expect(screen.getByTestId('handIn')).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('text-2'), 'We went');
    backend.routes[`${dayPath}/homework`] = () =>
      json({ version: 4, submittedAt: '2026-01-07T12:00:00Z' });
    await press('handIn');
    await settle();
    expect(saves().at(-1)).toMatchObject({
      answers: { ...answers, [speak]: { files: [], text: 'We went' } },
      submit: true,
    });
    expect(screen.getAllByText(/^Handed in Jan 7/)).toHaveLength(2);
    expect(screen.getByText('Last comment: Add a verb')).toBeOnTheScreen();
    await press('closePage');
    expect(screen.getByText('Passed')).toBeOnTheScreen();
    await press('closePage');
    expect(screen.getByLabelText(/Handed in$/)).toBeOnTheScreen();
  });

  test('work that passed is closed', async () => {
    const { backend } = returned({
      review: { [write]: passed, [speak]: { ...redo, passed: true } },
    });
    await openHomework(backend);
    expect(screen.getAllByText(/^Passed, returned Jan 6/)).toHaveLength(2);
    expect(screen.getByText('We swam')).toBeOnTheScreen();
    expect(screen.queryByTestId('text-2')).toBeNull();
    expect(screen.queryByTestId('handIn')).toBeNull();
    // The list was older than the homework, and says the same after it.
    await press('closePage');
    await press('closePage');
    expect(screen.getByLabelText(/Passed$/)).toBeOnTheScreen();
  });

  test('a notice about it opens the homework', async () => {
    const { backend } = returned();
    backend.routes[NOTICES_PATH] = () =>
      json({
        notices: [
          {
            ...noticesJson().notices[1],
            kind: 'homework',
            childId: childA,
            count: 1,
            updated: false,
            itemId: handInDailyId,
            title: 'Unit 4',
          },
        ],
      });
    backend.routes[NOTICES_READ_PATH] = () => json({ ok: true });
    await renderApp({ auth: new FakeAuth(parent), backend });
    await screen.findByTestId('reports-daily');
    await measureTabs();
    await press('tab-notifications');
    await fireEvent.press(await screen.findByText('Homework returned'));
    expect(await screen.findByTestId('homeworkPage')).toBeOnTheScreen();
  });
});

describe('the work of one homework', () => {
  const begin = (change: object, api: Partial<HomeworkWrites> = {}) =>
    new HomeworkWork(
      parseClassDay(classDayJson(change)),
      api as HomeworkWrites,
      childA,
      { handedIn: () => {}, sessionLost: () => {} }
    );

  test('drops what the teacher no longer asks for', () => {
    const files = [1, 2, 3].map((n) => ({
      id: fileId(n),
      itemId: write,
      kind: n === 3 ? 'pdf' : 'image',
      seconds: null,
      url: null,
    }));
    const work = begin({
      draft: {
        [write]: { files: [3, 1, 2, 8].map(fileId), text: 'not asked' },
        [fileId(99)]: { files: [], text: 'gone' },
      },
      files,
    });
    expect(work.getSnapshot().answers).toEqual({
      [write]: { files: [fileId(1), fileId(2)], text: '' },
    });
  });

  test('saves one at a time, each on top of the one before', async () => {
    const versions: number[] = [];
    let open = 0;
    const work = begin(
      {},
      {
        saveHomework: async (_child, _day, { version }) => {
          expect(++open).toBe(1);
          versions.push(version);
          await Promise.resolve();
          open--;
          return { version: version + 1, submittedAt: null };
        },
      }
    );
    work.write(speak, 'a');
    const first = work.flush();
    await Promise.resolve();
    await Promise.resolve();
    work.write(speak, 'ab');
    await Promise.all([first, work.flush(), work.flush()]);
    expect(versions).toEqual([0, 1]);
    expect(work.busy).toBe(false);
  });

  test('nothing is sent or saved after signing out', async () => {
    const saveHomework = jest.fn();
    const work = begin({}, { saveHomework });
    work.write(speak, 'a');
    work.dispose();
    await jest.advanceTimersByTimeAsync(5000);
    await work.flush();
    expect(saveHomework).not.toHaveBeenCalled();
    expect(work.busy).toBe(false);
  });
});

describe('rules for what is handed in', () => {
  test('reads what it knows and leaves the rest', () => {
    expect(parseHandIn({ hologram: { min: 1, max: 1 } })).toBeNull();
    expect(parseHandIn(null)).toBeNull();
    expect(
      parseHandIn({
        video: { min: 0, max: 2, minutes: 2, types: ['video/mp4', 'x/y'] },
      })
    ).toEqual({
      files: { video: { min: 0, max: 2, minutes: 2, types: ['video/mp4'] } },
      text: null,
    });
  });

  test('refuses what the server would refuse', () => {
    const ask = parseHandIn({ video: { min: 1, max: 1, minutes: 1 } })?.files
      .video;
    if (!ask) throw new Error('missing');
    const file = { uri: '', type: 'video/mp4', size: 1, seconds: 62 };
    expect(refusalOf('video', ask, file)).toBeNull();
    expect(refusalOf('video', ask, { ...file, seconds: 63 })).toBe('length');
    expect(refusalOf('video', ask, { ...file, type: 'video/3gpp' })).toBe(
      'type'
    );
    expect(refusalOf('video', ask, { ...file, size: 101 * 1024 * 1024 })).toBe(
      'size'
    );
  });

  test.each([
    ['small', { minutes: 3 }],
    ['medium', { minutes: 2 }],
    ['original', { minutes: 1, types: ['video/quicktime'] }],
  ])('takes a %s video for %j, so that it can be sent', async (size, rule) => {
    const ask = parseHandIn({ video: { min: 1, max: 1, ...rule } })?.files
      .video as FileAsk;
    choose.mockResolvedValue({ canceled: true, assets: null });
    await chooseVideos(1, ask);
    expect(choose).toHaveBeenLastCalledWith(
      expect.objectContaining({ videoExportPreset: size })
    );
  });

  test('is late only after the deadline, until it is returned', () => {
    const deadline = new Date('2026-01-05T13:00:00Z');
    const after = new Date('2026-01-05T13:00:01Z');
    const status = (change: Partial<HandInStanding>) =>
      handInStatus({
        deadline,
        submittedAt: null,
        returnedAt: null,
        redo: false,
        ...change,
      });
    expect(status({})).toBe('notHandedIn');
    expect(status({ submittedAt: deadline })).toBe('handedIn');
    expect(status({ submittedAt: after })).toBe('handedInLate');
    expect(status({ deadline: null, submittedAt: after })).toBe('handedIn');

    const returned = { submittedAt: deadline, returnedAt: after };
    expect(status(returned)).toBe('passed');
    expect(status({ ...returned, redo: true })).toBe('redo');
    // Done again after the deadline, as the teacher asked.
    const again = new Date('2026-01-06T13:00:00Z');
    expect(status({ ...returned, redo: true, submittedAt: again })).toBe(
      'handedIn'
    );
  });

  test('a file goes only to a safe address', async () => {
    const { backend } = center();
    backend.routes[`${dayPath}/files`] = () =>
      json({
        id: fileId(1),
        signedUrl: 'http://elsewhere.example.test/put',
        token: null,
        contentType: 'image/jpeg',
      });
    const api = new ParentApi({
      apiBase: 'https://api.example.test',
      token: async () => 'token-1',
      fetch: backend.fetch,
    });
    await expect(
      api.sendHomeworkFile(
        childA,
        handInDailyId,
        { itemId: write, kind: 'image' },
        { uri: 'file:///a.jpg', type: 'image/jpeg', size: 1, seconds: null },
        () => {},
        new AbortController().signal
      )
    ).rejects.toMatchObject({ failure: 'malformed' });
    expect(upload).not.toHaveBeenCalled();
  });
});
