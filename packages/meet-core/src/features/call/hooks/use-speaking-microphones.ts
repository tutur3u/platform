'use client';

import { useEffect, useRef, useState } from 'react';
import { computeRmsLevel } from '../lib/lobby-media';

const SAMPLE_MS = 80;
const SPEECH_HOLD_MS = 400;
const SPEECH_LEVEL = 0.05;
const SILENT: ReadonlySet<MediaStreamTrack> = new Set();

type MicrophoneSource = {
  node: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  samples: Float32Array<ArrayBuffer>;
  lastSpeechAt: number;
};

function disconnect({ node, analyser }: MicrophoneSource) {
  node.disconnect();
  analyser.disconnect();
}

/** Sample the microphones shown on one stage without altering their playback. */
export function useSpeakingMicrophones(tracks: readonly MediaStreamTrack[]) {
  const requested = useRef<ReadonlySet<MediaStreamTrack>>(SILENT);
  const [speaking, setSpeaking] = useState(SILENT);
  const hasTracks = tracks.length > 0;

  useEffect(() => {
    requested.current = new Set(tracks);
  }, [tracks]);

  useEffect(() => {
    if (!hasTracks || typeof AudioContext === 'undefined') {
      setSpeaking(SILENT);
      return;
    }
    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      return;
    }

    const sources = new Map<MediaStreamTrack, MicrophoneSource>();
    const resume = () => {
      if (context.state !== 'running')
        void context.resume().catch(() => undefined);
    };
    resume();
    document.addEventListener('click', resume, true);
    document.addEventListener('keydown', resume, true);

    let previous = SILENT;
    const timer = setInterval(() => {
      for (const [track, source] of sources) {
        if (requested.current.has(track) && track.readyState === 'live')
          continue;
        disconnect(source);
        sources.delete(track);
      }

      const now = performance.now();
      const current = new Set<MediaStreamTrack>();
      for (const track of requested.current) {
        let source = sources.get(track);
        if (
          track.readyState !== 'live' ||
          !track.enabled ||
          track.muted ||
          context.state !== 'running'
        ) {
          if (source) source.lastSpeechAt = -Infinity;
          continue;
        }
        if (!source) {
          try {
            const node = context.createMediaStreamSource(
              new MediaStream([track])
            );
            const analyser = context.createAnalyser();
            analyser.fftSize = 2048;
            // Leave the analyser output unconnected so the mic is never played back here.
            node.connect(analyser);
            source = {
              node,
              analyser,
              samples: new Float32Array(analyser.fftSize),
              lastSpeechAt: -Infinity,
            };
            sources.set(track, source);
          } catch {
            // A microphone meter is optional when the browser cannot use the track.
            continue;
          }
        }
        source.analyser.getFloatTimeDomainData(source.samples);
        if (computeRmsLevel(source.samples) >= SPEECH_LEVEL)
          source.lastSpeechAt = now;
        if (now - source.lastSpeechAt < SPEECH_HOLD_MS) current.add(track);
      }

      if (
        current.size === previous.size &&
        [...current].every((track) => previous.has(track))
      )
        return;
      previous = current;
      setSpeaking(current);
    }, SAMPLE_MS);

    return () => {
      clearInterval(timer);
      document.removeEventListener('click', resume, true);
      document.removeEventListener('keydown', resume, true);
      for (const source of sources.values()) disconnect(source);
      void context.close().catch(() => undefined);
    };
  }, [hasTracks]);

  return hasTracks ? speaking : SILENT;
}
