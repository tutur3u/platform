import type { UpskiiNativeState } from '@tuturuuu/internal-api/upskii-native';
import type { UpskiiPresentation } from '@tuturuuu/realtime/meet/room-upskii-presentation';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { UpskiiNativePanel } from '../../src/features/call/tools/upskii/upskii-native-panel';
import { UpskiiPresentingView } from '../../src/features/call/tools/upskii/upskii-presenting-view';

const meetingId = '5b7e235c-0113-4e87-a35c-e988f25edca8';
const item = {
  id: 'week-1',
  title: 'Week 1',
  classTitle: 'Engineering Computing 1',
  url: 'https://app.upskii.com/classes/example/lessons/week-1',
};
const presentationKey = '00000000-0000-4000-8000-000000000001';

const lesson: UpskiiNativeState = {
  allowedActions: ['approve'],
  content: {
    kind: 'lesson',
    sections: [
      {
        title: 'Getting started',
        markdown:
          'Compare two ways to solve a problem before you start writing code.\n\n1. State the inputs and the output.\n2. Work through a small example.\n3. Check what happens with an empty input.',
      },
      {
        title: 'Try it together',
        markdown:
          'Write down an example of an input that your program should reject.\n\n- An empty string\n- A negative count\n- A value that is too large',
      },
      {
        title: 'Edge cases',
        markdown:
          'Check what your program does at the boundaries before you share it with the class.',
      },
    ],
  },
  requests: [{ id: 'fixture-request', displayName: 'An Nguyễn' }],
};

const assessment: UpskiiNativeState = {
  allowedActions: ['submit'],
  content: {
    kind: 'assessment',
    attempt: {
      status: 'in_progress',
      id: 'fixture-attempt',
      deadlineAt: null,
      questions: [
        {
          kind: 'choice',
          id: 'q1',
          prompt: 'Which input should this function accept?',
          choices: [
            { id: 'text', label: 'A string' },
            { id: 'count', label: 'A positive integer' },
          ],
        },
        {
          kind: 'long',
          id: 'q2',
          prompt: 'Explain the result for an empty input.',
        },
      ],
    },
  },
  requests: [],
};

export function UpskiiFixtureScene({
  quiz,
  attendee = false,
}: {
  quiz: boolean;
  attendee?: boolean;
}) {
  const client = useQueryClient();
  const [section, setSection] = useState(attendee ? 1 : 0);
  useState(() => {
    const key = [
      'meet',
      'upskii-native',
      meetingId,
      undefined,
      presentationKey,
      0,
    ];
    client.setQueryDefaults(key, {
      staleTime: Infinity,
      refetchOnWindowFocus: false,
    });
    client.setQueryData(
      key,
      quiz
        ? assessment
        : attendee
          ? { ...lesson, allowedActions: [], requests: [] }
          : lesson
    );
  });
  const presentation: UpskiiPresentation = {
    item: quiz
      ? {
          ...item,
          kind: 'assessment',
          title: 'Week 1 practice',
          url: 'https://app.upskii.com/classes/example/assessments/week-1',
        }
      : { ...item, kind: 'lesson' },
    instanceId: presentationKey,
    presenterId: 'presenter',
    startedAt: '2026-11-29T00:00:00Z',
    revision: 1,
    section,
  };
  return (
    <main className="mx-auto max-w-5xl p-6">
      <div className="rounded-xl border bg-background p-5">
        <UpskiiPresentingView
          presentation={presentation}
          nativePanel={
            <UpskiiNativePanel
              meetingId={meetingId}
              presentation={presentation}
              changed={0}
              navigate={quiz || attendee ? undefined : setSection}
            />
          }
        />
      </div>
    </main>
  );
}
