import type {
  CloudflareSfuClient,
  MeetSfuIntent,
} from '../../../packages/realtime/src/meet';
import {
  getSessionIceServers,
  TURN_CREDENTIAL_TTL_SECONDS,
  type TurnEnv,
} from './turn-credentials';

export async function runRoomSfuIntent(
  client: CloudflareSfuClient,
  env: TurnEnv,
  { message }: MeetSfuIntent
) {
  if (message.type === 'sfu.session.create') {
    const credentialsRequestedAt = Date.now();
    const [session, iceServers] = await Promise.all([
      client.createSession(message.sessionDescription),
      getSessionIceServers(env),
    ]);
    if (!session || typeof session !== 'object' || Array.isArray(session))
      throw new Error('Invalid SFU session response');
    return {
      ...session,
      iceServers,
      ...(iceServers
        ? {
            turnExpiresAt:
              credentialsRequestedAt + TURN_CREDENTIAL_TTL_SECONDS * 1000,
          }
        : {}),
    };
  }
  if (
    message.type === 'sfu.tracks.publish' ||
    message.type === 'sfu.tracks.subscribe'
  )
    return client.addTracks(message);
  if (message.type === 'sfu.renegotiate') return client.renegotiate(message);
  if (message.type === 'sfu.tracks.update') return client.updateTracks(message);
  return client.closeTracks(message);
}
