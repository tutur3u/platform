import {
  LEGACY_MEET_CAMERA_RIDS,
  MEET_CAMERA_RIDS,
  type MeetRealtimeTrackKind,
  type MeetStreamEntitlement,
} from '@tuturuuu/realtime/meet';
import { useCallback, useEffect, useRef } from 'react';
import type { CallState } from './call-state';
import { meetTransportAudience } from './negotiation';
import type { StageVideoWindow } from './room-actions';
import {
  contentHintFor,
  CPU_SAMPLE_SPACING_MS,
  cpuLimitationOf,
  initialCpuPressure,
  nextCpuPressure,
  senderPriority,
} from './sender-profile';
import { readMeetMediaFlags } from './media-flags';
import { type MediaPolicy, resolveSmallMode } from './media-policy';
import type { MediaQualityRecorder } from './media-quality';
import {
  captureHeight,
  clampToStreamCap,
  streamCapFor,
} from './stream-entitlement';
import {
  floorLimits,
  floorScale,
  initialVideoLadder,
  nextVideoStep,
  videoStepDemand,
  type VideoStep,
} from './video-ladder';

export type BandwidthMode = 'auto' | 'saver' | 'quality';
type Audience = {
  participants?: number;
  visibleTiles?: number;
  spotlight?: boolean;
  /** Thumbnail mode applies to this room or was chosen on this device. */
  smallMode?: boolean;
  /** Send only the half and quarter camera layers. */
  thumbnailOnly?: boolean;
};
/** A publisher who spoke this recently keeps its full layer for the spotlight. */
const RECENT_SPEECH_MS = 20_000;
type Network = {
  available: number | null;
  rtt: number | null;
  loss: number | null;
};
// Highest quality first. Current RIDs sort the same way so the SFU's
// ASCII-ordered fallback steps down one layer at a time.
const CAMERA_LAYERS = [
  { scale: 1, share: 0.65 },
  { scale: 2, share: 0.25 },
  { scale: 4, share: 0.1 },
];
/** A share that is optimized for video, on a link and device that can send it. */
const SMOOTH_SCREEN_FPS = 30;

/** Index of an encoding's layer in `CAMERA_LAYERS` under either RID scheme. */
function cameraLayerIndex(
  encodings: RTCRtpEncodingParameters[],
  rid: string | undefined
) {
  const ascii = encodings.some(
    (encoding) => encoding.rid === 'f' || encoding.rid === 'q'
  );
  return (
    (ascii ? MEET_CAMERA_RIDS : LEGACY_MEET_CAMERA_RIDS) as readonly (
      | string
      | undefined
    )[]
  ).indexOf(rid);
}

export function encodingBudget(
  kind: string,
  mode: BandwidthMode,
  available: number | null,
  roundTripMs: number | null,
  { participants = 0, visibleTiles = 0, spotlight = false }: Audience = {},
  packetLoss?: number | null
): RTCRtpEncodingParameters {
  if (kind === 'audio' || kind === 'screen_audio')
    return { maxBitrate: kind === 'audio' ? 48000 : 96000 };
  const constrained =
    mode === 'saver' ||
    (available !== null && available < 650000) ||
    (roundTripMs !== null && roundTripMs > 500) ||
    (packetLoss != null && packetLoss >= 0.05);
  if (kind === 'screen')
    return {
      maxBitrate: constrained ? 600000 : 1800000,
      maxFramerate: constrained ? 8 : 15,
      scaleResolutionDownBy: 1,
    };
  const dense = !spotlight && (participants >= 35 || visibleTiles >= 9);
  return {
    maxBitrate: constrained
      ? 260000
      : dense
        ? participants >= 50
          ? 440000
          : 550000
        : !spotlight && participants >= 15
          ? 650000
          : mode === 'quality' || spotlight
            ? 1400000
            : 900000,
    maxFramerate: constrained ? 15 : dense ? 18 : 24,
    scaleResolutionDownBy: constrained || dense ? 2 : 1,
  };
}

export function initialSendEncodings(
  kind: MeetRealtimeTrackKind,
  participants: number,
  simulcast = true,
  rids: readonly string[] = MEET_CAMERA_RIDS
) {
  const priority = senderPriority(kind);
  const budget = {
    ...encodingBudget(kind, 'auto', null, null, { participants }),
    priority,
    networkPriority: priority,
  };
  if (kind !== 'video' || !simulcast) return [budget];
  return CAMERA_LAYERS.map(({ scale, share }, index) => ({
    ...budget,
    rid: rids[index],
    scaleResolutionDownBy: scale,
    maxBitrate: Math.round((budget.maxBitrate ?? 900000) * share),
  }));
}

export function planSenderEncodings(
  kind: MeetRealtimeTrackKind,
  mode: BandwidthMode,
  network: Network,
  audience: Audience,
  hasAudience: boolean,
  encodings: RTCRtpEncodingParameters[],
  videoSenders = 1,
  videoStep?: number,
  cpuLimited = false,
  captureHeightPx?: number | null
) {
  const visual = kind === 'video' || kind === 'screen';
  // A weak link steps the camera down the ladder; it never switches it off.
  const step: VideoStep =
    kind === 'video'
      ? ((videoStep ??
          videoStepDemand(
            network,
            videoSenders,
            mode === 'saver' ||
              (network.available !== null && network.available < 650000) ||
              (network.rtt !== null && network.rtt > 500) ||
              (network.loss ?? 0) >= 0.05
          )) as VideoStep)
      : 0;
  const budget = encodingBudget(
    kind,
    step >= 1 ? 'saver' : mode,
    network.available,
    network.rtt,
    audience,
    network.loss
  );
  const availableShare =
    visual && network.available !== null
      ? Math.max(
          0,
          Math.floor(((network.available - 144000) * 0.8) / videoSenders)
        )
      : Infinity;
  const maxBitrate = Math.min(budget.maxBitrate ?? Infinity, availableShare);
  return encodings.map((encoding) => {
    const layerIndex =
      kind === 'video' && encodings.length > 1
        ? cameraLayerIndex(encodings, encoding.rid)
        : -1;
    const layer = layerIndex < 0 ? undefined : CAMERA_LAYERS[layerIndex];
    const cheap = step >= 1 || mode === 'saver' || maxBitrate < 360000;
    // A CPU-bound encoder sheds the full layer and frame rate; a screen keeps
    // its resolution and gives up frames.
    const cpu =
      cpuLimited && visual
        ? {
            maxFramerate: Math.min(
              budget.maxFramerate ?? 30,
              kind === 'screen' ? 5 : 15
            ),
            ...(kind === 'video' && !layer
              ? {
                  scaleResolutionDownBy: Math.max(
                    2,
                    budget.scaleResolutionDownBy ?? 1
                  ),
                }
              : {}),
          }
        : {};
    // From step 2 the lowest layer carries the camera alone at the floor.
    const floored = kind === 'video' && step >= 2;
    const lowest = layerIndex < 0 || layerIndex === CAMERA_LAYERS.length - 1;
    const floor = floored
      ? {
          ...floorLimits(step, availableShare),
          scaleResolutionDownBy: Math.max(
            layer?.scale ?? encoding.scaleResolutionDownBy ?? 1,
            floorScale(captureHeightPx)
          ),
        }
      : {};
    return {
      ...encoding,
      ...budget,
      ...cpu,
      ...(visual
        ? {
            maxBitrate: Math.max(
              1,
              Math.floor(maxBitrate * (layer?.share ?? 1))
            ),
            ...(layer ? { scaleResolutionDownBy: layer.scale } : {}),
          }
        : {}),
      ...(floored && lowest ? floor : {}),
      active:
        hasAudience &&
        !(floored && !lowest) &&
        !(layerIndex === 0 && (cheap || cpuLimited || audience.thumbnailOnly)),
    };
  });
}

/** Change sender limits in-place: weak links step video down, never off. */
export function watchSenderBandwidth({
  readPeer,
  readSenders,
  mode,
  hasAudience,
  audience = () => ({}),
  recorder,
  streamLimits,
}: {
  readPeer: () => RTCPeerConnection | null;
  readSenders: () => Map<string, RTCRtpSender>;
  mode: () => BandwidthMode;
  hasAudience: (kind: MeetRealtimeTrackKind) => boolean;
  audience?: () => Audience;
  recorder?: Pick<MediaQualityRecorder, 'recordSender'>;
  /** Signed stream ceilings; absent means the free tier. */
  streamLimits?: () => MeetStreamEntitlement | undefined;
}) {
  let active = true;
  let running = false;
  /** Something changed during a pass, which may have been past it already. */
  let again = false;
  let ladder = initialVideoLadder();
  let constrained = false;
  let healthy = 0;
  let previousPeer: RTCPeerConnection | null = null;
  let cpu = initialCpuPressure();
  let lastCpuSampleAt = -Infinity;
  let lastSpokeAt = -Infinity;
  let sent: { bytes: number; at: number } | null = null;
  const applied = new WeakMap<RTCRtpSender, string>();
  const update = async () => {
    if (!active) return;
    if (running) {
      again = true;
      return;
    }
    const pc = readPeer();
    if (pc?.connectionState !== 'connected' || pc.signalingState !== 'stable') {
      // A publisher that is gone has nothing to report.
      if (!pc || pc.connectionState === 'closed') recorder?.recordSender(null);
      return;
    }
    if (previousPeer !== pc) {
      previousPeer = pc;
      sent = null;
      ladder = initialVideoLadder();
      constrained = false;
      healthy = 0;
      cpu = initialCpuPressure();
    }
    running = true;
    try {
      const network: Network = { available: null, rtt: null, loss: null };
      const reasons: string[] = [];
      let bytesSent = 0;
      // Speech means the microphone sender's source, never shared audio.
      const micTracks = new Set(
        [...readSenders()].flatMap(([name, sender]) =>
          name.endsWith('-audio') && sender.track ? [sender.track.id] : []
        )
      );
      let micMeasured = false;
      // Largest active send dimensions per publication kind, by MID.
      const kindByMid = new Map(
        (pc.getTransceivers?.() ?? []).flatMap((transceiver) => {
          const name = [...readSenders()].find(
            ([, sender]) => sender === transceiver.sender
          )?.[0];
          return transceiver.mid && name
            ? [
                [
                  transceiver.mid,
                  name.endsWith('-screen') ? 'screen' : 'camera',
                ],
              ]
            : [];
        })
      );
      const dims = {
        cameraHeight: null as number | null,
        cameraFps: null as number | null,
        screenHeight: null as number | null,
        screenFps: null as number | null,
      };
      for (const stat of (await pc.getStats()).values()) {
        if (
          stat.type === 'outbound-rtp' &&
          stat.kind === 'video' &&
          stat.active !== false
        ) {
          const kind = kindByMid.get(stat.mid);
          const height = Number.isFinite(stat.frameHeight)
            ? stat.frameHeight
            : null;
          const fps = Number.isFinite(stat.framesPerSecond)
            ? stat.framesPerSecond
            : null;
          if (kind === 'camera' || kind === 'screen') {
            const h = `${kind}Height` as const;
            const f = `${kind}Fps` as const;
            if (height !== null) dims[h] = Math.max(dims[h] ?? 0, height);
            if (fps !== null) dims[f] = Math.max(dims[f] ?? 0, fps);
          }
        }
        if (stat.type === 'outbound-rtp' && Number.isFinite(stat.bytesSent))
          bytesSent += stat.bytesSent;
        if (
          stat.type === 'media-source' &&
          stat.kind === 'audio' &&
          micTracks.has(stat.trackIdentifier) &&
          typeof stat.audioLevel === 'number'
        ) {
          micMeasured = true;
          if (stat.audioLevel >= 0.05) lastSpokeAt = Date.now();
        }
        if (
          stat.type === 'outbound-rtp' &&
          stat.kind === 'video' &&
          // A paused layer keeps reporting its last reason.
          stat.active !== false &&
          typeof stat.qualityLimitationReason === 'string'
        )
          reasons.push(stat.qualityLimitationReason);
        if (
          stat.type === 'candidate-pair' &&
          stat.state === 'succeeded' &&
          (stat.nominated || stat.selected)
        ) {
          if (
            Number.isFinite(stat.availableOutgoingBitrate) &&
            stat.availableOutgoingBitrate >= 0
          )
            network.available = stat.availableOutgoingBitrate;
          if (
            Number.isFinite(stat.currentRoundTripTime) &&
            stat.currentRoundTripTime >= 0
          )
            network.rtt = stat.currentRoundTripTime * 1000;
        }
        if (
          stat.type === 'remote-inbound-rtp' &&
          Number.isFinite(stat.fractionLost) &&
          stat.fractionLost >= 0 &&
          stat.fractionLost <= 1
        )
          network.loss = Math.max(network.loss ?? 0, stat.fractionLost);
      }
      const now = Date.now();
      const sendKbps =
        sent && now > sent.at && bytesSent >= sent.bytes
          ? ((bytesSent - sent.bytes) * 8) / (now - sent.at)
          : null;
      sent = { bytes: bytesSent, at: now };
      if (!readMeetMediaFlags().cpuAdaptation) cpu = initialCpuPressure();
      else if (now - lastCpuSampleAt >= CPU_SAMPLE_SPACING_MS) {
        // Refreshes between timer ticks do not count toward recovery.
        lastCpuSampleAt = now;
        cpu = nextCpuPressure(cpu, cpuLimitationOf(reasons), now);
      }
      const senders = [...readSenders().entries()];
      const videos = Math.max(
        1,
        senders.filter(([, sender]) => sender.track?.kind === 'video').length
      );
      const room = audience();
      // In thumbnail mode most viewers draw this camera small; only a recent
      // speaker is likely to be spotlit at full size.
      // A live microphone the browser does not measure keeps the full layer.
      room.thumbnailOnly =
        !!room.smallMode &&
        (micMeasured || !micTracks.size) &&
        Date.now() - lastSpokeAt > RECENT_SPEECH_MS;
      if (
        (network.available !== null && network.available < 650000) ||
        (network.rtt !== null && network.rtt > 500) ||
        (network.loss ?? 0) >= 0.05
      ) {
        constrained = true;
        healthy = 0;
      } else if (Object.values(network).some((value) => value !== null)) {
        if (++healthy >= 4) constrained = false;
      } else healthy = 0;
      const currentMode = constrained ? 'saver' : mode();
      ladder = nextVideoStep(
        ladder,
        Object.values(network).some((value) => value !== null)
          ? videoStepDemand(network, videos, currentMode === 'saver')
          : null
      );
      let sendLayers = 0;
      for (const [name, sender] of senders) {
        if (!active || readPeer() !== pc) break;
        if (!sender.track) continue;
        const kind = name.endsWith('-screen_audio')
          ? 'screen_audio'
          : name === 'screen' || name.endsWith('-screen')
            ? 'screen'
            : sender.track.kind === 'audio'
              ? 'audio'
              : 'video';
        const parameters = sender.getParameters() as RTCRtpSendParameters & {
          degradationPreference?: string;
        };
        if (!parameters.encodings?.length) continue;
        // Screens keep text legible by giving up frame rate before resolution,
        // unless the person optimizes the share for video.
        const smooth =
          kind === 'screen' && sender.track.contentHint === 'motion';
        if (kind === 'screen')
          parameters.degradationPreference = smooth
            ? 'maintain-framerate'
            : 'maintain-resolution';
        const target = clampToStreamCap(
          planSenderEncodings(
            kind,
            currentMode,
            network,
            room,
            hasAudience(kind),
            parameters.encodings,
            videos,
            ladder.step,
            cpu.limited,
            captureHeight(sender.track)
          ).map((encoding) =>
            smooth && currentMode !== 'saver' && !cpu.limited
              ? { ...encoding, maxFramerate: SMOOTH_SCREEN_FPS }
              : encoding
          ),
          streamCapFor(streamLimits?.(), kind),
          captureHeight(sender.track)
        );
        if (kind === 'video')
          sendLayers = target.filter((encoding) => encoding.active).length;
        const signature = JSON.stringify([
          target,
          parameters.degradationPreference,
        ]);
        if (applied.get(sender) === signature) continue;
        if (pc.signalingState !== 'stable') break;
        parameters.encodings = target;
        try {
          await sender.setParameters(parameters);
          applied.set(sender, signature);
        } catch {
          // Unsupported browser controls leave the existing sender running.
        }
      }
      // Stats from a peer that was replaced, closed or disposed meanwhile
      // describe nothing live.
      if (active && readPeer() === pc && pc.connectionState === 'connected')
        recorder?.recordSender({
          sendKbps,
          availableSendKbps:
            network.available === null ? null : network.available / 1000,
          rttMs: network.rtt,
          loss: network.loss,
          cpuLimited: cpu.limited,
          sendLayers,
          ...dims,
        });
    } catch {
      // Transient stats errors leave the existing sender running.
    } finally {
      running = false;
      if (again) {
        again = false;
        void update();
      }
    }
  };
  const timer = setInterval(() => void update(), 3000);
  void update();
  return {
    refresh: () => void update(),
    dispose: () => {
      active = false;
      clearInterval(timer);
    },
  };
}

export function useAdaptiveSenderBandwidth({
  peer,
  senders,
  state,
  stage,
  policy,
}: {
  peer: { current: RTCPeerConnection | null };
  senders: { current: Map<string, RTCRtpSender> };
  state: { current: CallState };
  stage: { current: StageVideoWindow | null };
  policy?: MediaPolicy;
}) {
  const mode = useRef<BandwidthMode>('auto');
  const refresh = useRef<() => void>(() => undefined);
  useEffect(() => {
    const watcher = watchSenderBandwidth({
      readPeer: () => peer.current,
      readSenders: () => senders.current,
      mode: () => mode.current,
      hasAudience: (kind) => meetTransportAudience(state.current, kind) > 0,
      recorder: policy?.quality,
      streamLimits: () => state.current.streamLimits,
      audience: () => ({
        participants: Object.keys(state.current.participants).length,
        visibleTiles: stage.current?.cameraUserIds.length,
        spotlight:
          !!state.current.selfUserId &&
          stage.current?.spotlightUserId === state.current.selfUserId,
        smallMode: resolveSmallMode(
          policy?.getSnapshot().smallModePreference ?? 'auto',
          Object.keys(state.current.participants).length,
          false
        ),
      }),
    });
    refresh.current = watcher.refresh;
    // Only the thumbnail preference changes what this device sends.
    let preference = policy?.getSnapshot().smallModePreference;
    const unsubscribe = policy?.subscribe(() => {
      const next = policy.getSnapshot().smallModePreference;
      if (next === preference) return;
      preference = next;
      watcher.refresh();
    });
    return () => {
      unsubscribe?.();
      watcher.dispose();
    };
  }, [peer, policy, senders, stage, state]);
  const setBandwidthMode = useCallback((next: BandwidthMode) => {
    mode.current = next;
    refresh.current();
  }, []);
  return {
    setBandwidthMode,
    getBandwidthMode: () => mode.current,
    refresh: useCallback(() => refresh.current(), []),
  };
}

export function addLocalTransceiver(
  pc: RTCPeerConnection,
  source: MediaStreamTrack,
  kind: MeetRealtimeTrackKind,
  count: number,
  rids: readonly string[] = MEET_CAMERA_RIDS,
  limits?: MeetStreamEntitlement
) {
  source.contentHint = contentHintFor(kind, source);
  // Encoders start within the signed ceiling, before the first watcher pass.
  const capped = (encodings: RTCRtpEncodingParameters[]) =>
    clampToStreamCap(
      encodings,
      streamCapFor(limits, kind),
      captureHeight(source)
    );
  let transceiver: RTCRtpTransceiver;
  try {
    transceiver = pc.addTransceiver(source, {
      direction: 'sendonly',
      sendEncodings: capped(initialSendEncodings(kind, count, true, rids)),
    });
  } catch (error) {
    if (kind !== 'video') throw error;
    transceiver = pc.addTransceiver(source, {
      direction: 'sendonly',
      sendEncodings: capped(initialSendEncodings(kind, count, false)),
    });
  }
  return transceiver;
}
