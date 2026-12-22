import { create } from 'zustand';
import type { ReceivedContent } from '@connect/client';
import type { Content, IceConfig } from '@connect/protocol';
import { client, notify, recordCall } from './engine';

/**
 * Calls.
 *
 * 1:1: plain WebRTC between the two devices. The offer/answer (including the
 * DTLS fingerprints that key the SRTP media) travel inside Signal messages, so
 * the call is end-to-end encrypted and authenticated by the same identity keys
 * as the chat; the server only relays opaque ciphertext and hands out
 * STUN/TURN settings. Candidates are gathered before sending (no trickle) to
 * keep the number of messages small.
 *
 * Groups: a LiveKit SFU forwards media. Every participant encrypts frames with
 * a per-call key that is distributed inside Signal messages to group members,
 * so the SFU cannot decrypt audio or video.
 */

type Outcome = NonNullable<import('./idb').LocalMessage['call']>['outcome'];

export interface ActiveCall {
  callId: string;
  peer: string;
  video: boolean;
  direction: 'in' | 'out';
  status: 'ringing' | 'connecting' | 'active' | 'ended';
  startedAt?: number;
  local?: MediaStream;
  remote?: MediaStream;
  muted: boolean;
  cameraOff: boolean;
  sharing: boolean;
  note?: string;
}

export interface GroupCall {
  groupId: string;
  callId: string;
  key: string;
  video: boolean;
  status: 'invited' | 'joining' | 'active';
  from?: string;
  participants: { id: string; name: string; tracks: MediaStreamTrack[] }[];
  local?: MediaStream;
  muted: boolean;
  cameraOff: boolean;
}

export const useCall = create<{ call: ActiveCall | null; group: GroupCall | null }>(() => ({ call: null, group: null }));
const set = (patch: Partial<ActiveCall>) => {
  const c = useCall.getState().call;
  if (c) useCall.setState({ call: { ...c, ...patch } });
};

let pc: RTCPeerConnection | null = null;
let pendingOffer: string | null = null;
let ringTimer: ReturnType<typeof setTimeout> | undefined;
let ringtone: { stop(): void } | null = null;
let ice: { at: number; cfg: IceConfig } | null = null;
/** A finished call stays on screen for a moment; it must not count as being in a call. */
const inCall = () => {
  const { call, group } = useCall.getState();
  return !!group || (!!call && call.status !== 'ended');
};
const isLive = (callId: string) => useCall.getState().call?.callId === callId && useCall.getState().call?.status !== 'ended';

const SIGNAL_TTL = 60;

async function iceConfig() {
  // Relay credentials expire, so they are not kept for long.
  if (!ice || Date.now() - ice.at > 10 * 60_000) ice = { at: Date.now(), cfg: await client.api<IceConfig>('/calls/ice') };
  return ice.cfg;
}

export async function sfuAvailable() {
  try {
    return !!(await iceConfig()).sfu;
  } catch {
    return false;
  }
}

function signal(peer: string, callId: string, action: Extract<Content, { t: 'call' }>['action'], extra: { sdp?: string; video?: boolean } = {}) {
  return client.send(peer, { t: 'call', id: client.newId(), conversationWith: peer, callId, action, sentAt: Date.now(), ...extra }, { ttlSec: SIGNAL_TTL });
}

async function media(video: boolean) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot access a microphone or camera.');
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false });
  } catch (e) {
    const name = (e as DOMException).name;
    throw new Error(name === 'NotAllowedError' ? 'Microphone/camera access was denied. Allow it in your browser settings to make calls.' : name === 'NotFoundError' ? 'No microphone or camera was found.' : `Could not start media: ${(e as Error).message}`);
  }
}

async function makePeer(video: boolean) {
  const conn = new RTCPeerConnection({ iceServers: (await iceConfig()).iceServers, bundlePolicy: 'max-bundle' });
  const remote = new MediaStream();
  conn.ontrack = (e) => {
    remote.addTrack(e.track);
    set({ remote });
  };
  conn.onconnectionstatechange = () => {
    if (conn.connectionState === 'connected') {
      const c = useCall.getState().call;
      if (c && c.status !== 'active') set({ status: 'active', startedAt: Date.now() });
    }
    if (conn.connectionState === 'failed') void end('failed', true);
  };
  if (!video) conn.addTransceiver('video', { direction: 'inactive' });
  return conn;
}

async function gathered(conn: RTCPeerConnection, ms = 2500) {
  if (conn.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    conn.addEventListener('icegatheringstatechange', () => {
      if (conn.iceGatheringState === 'complete') (clearTimeout(t), resolve());
    });
  });
}

function startRingtone() {
  try {
    const ctx = new AudioContext();
    const g = ctx.createGain();
    g.gain.value = 0.05;
    g.connect(ctx.destination);
    const beep = () => {
      for (const [f, t] of [
        [660, 0],
        [880, 0.25],
      ] as const) {
        const o = ctx.createOscillator();
        o.frequency.value = f;
        o.connect(g);
        o.start(ctx.currentTime + t);
        o.stop(ctx.currentTime + t + 0.2);
      }
    };
    beep();
    const i = setInterval(beep, 2000);
    ringtone = { stop: () => (clearInterval(i), void ctx.close()) };
  } catch {
    ringtone = null;
  }
}

export async function startCall(peer: string, video: boolean) {
  if (inCall()) throw new Error('You are already in a call.');
  const callId = client.newId();
  useCall.setState({ call: { callId, peer, video, direction: 'out', status: 'connecting', muted: false, cameraOff: false, sharing: false } });
  try {
    const conn = await openMedia(callId, video);
    if (!conn) return; // hung up while the camera or microphone was starting
    const local = useCall.getState().call!.local!;
    for (const t of local.getTracks()) conn.addTrack(t, local);
    await conn.setLocalDescription(await conn.createOffer());
    await gathered(conn);
    if (!isLive(callId)) return;
    set({ status: 'ringing' });
    await signal(peer, callId, 'offer', { sdp: conn.localDescription!.sdp, video });
    ringTimer = setTimeout(() => {
      if (isLive(callId) && useCall.getState().call?.status === 'ringing') {
        void signal(peer, callId, 'hangup');
        void end('missed', true);
      }
    }, 45_000);
  } catch (e) {
    if (!isLive(callId)) return;
    await end('failed', true);
    throw e;
  }
}

/** Starts the microphone/camera and the connection. Returns null, with everything released, if the call ended meanwhile. */
async function openMedia(callId: string, video: boolean) {
  const local = await media(video);
  const conn = isLive(callId) ? await makePeer(video).catch((e) => (local.getTracks().forEach((t) => t.stop()), Promise.reject(e))) : null;
  if (!conn || !isLive(callId)) {
    local.getTracks().forEach((t) => t.stop());
    conn?.close();
    return null;
  }
  set({ local });
  pc = conn;
  return conn;
}

export async function acceptCall() {
  const c = useCall.getState().call;
  if (!c || c.direction !== 'in' || !pendingOffer) return;
  ringtone?.stop();
  set({ status: 'connecting' });
  try {
    const offer = pendingOffer;
    const conn = await openMedia(c.callId, c.video);
    if (!conn) return;
    await conn.setRemoteDescription({ type: 'offer', sdp: offer });
    for (const t of useCall.getState().call!.local!.getTracks()) conn.addTrack(t, useCall.getState().call!.local!);
    await conn.setLocalDescription(await conn.createAnswer());
    await gathered(conn);
    if (!isLive(c.callId)) return;
    await signal(c.peer, c.callId, 'answer', { sdp: conn.localDescription!.sdp });
  } catch (e) {
    if (!isLive(c.callId)) return;
    void signal(c.peer, c.callId, 'hangup');
    await end('failed', false);
    notify((e as Error).message, 'error');
  }
}

export async function declineCall() {
  const c = useCall.getState().call;
  if (!c) return;
  await signal(c.peer, c.callId, 'reject').catch(() => undefined);
  await end('declined', false);
}

export async function hangUp() {
  const c = useCall.getState().call;
  if (!c) return;
  await signal(c.peer, c.callId, 'hangup').catch(() => undefined);
  await end(c.status === 'active' ? 'completed' : c.direction === 'out' ? 'cancelled' : 'declined', c.direction === 'out');
}

export function toggleMute() {
  const c = useCall.getState().call;
  if (!c?.local) return;
  c.local.getAudioTracks().forEach((t) => (t.enabled = c.muted));
  set({ muted: !c.muted });
}

export function toggleCamera() {
  const c = useCall.getState().call;
  if (!c?.local) return;
  c.local.getVideoTracks().forEach((t) => (t.enabled = c.cameraOff));
  set({ cameraOff: !c.cameraOff });
}

/**
 * Whether this browser can capture the screen. Phone browsers and the Android/iOS app web views
 * do not offer screen capture to web pages, so the button is replaced by "switch camera" there.
 */
export const canShareScreen = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

let facing: 'user' | 'environment' = 'user';
/** Switches between the front and back camera during a video call (phones). */
export async function switchCamera() {
  const c = useCall.getState().call;
  const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
  if (!c?.local || !sender) return;
  const next = facing === 'user' ? 'environment' : 'user';
  const old = c.local.getVideoTracks()[0];
  // Some phones cannot open two cameras at once: release the current one first.
  old?.stop();
  let track: MediaStreamTrack | undefined;
  try {
    track = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: next }, width: { ideal: 1280 }, height: { ideal: 720 } } })).getVideoTracks()[0];
  } catch {
    track = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } })).getVideoTracks()[0];
    notify('This device has only one camera.', 'error');
  }
  if (!track) return;
  if (track.getSettings().facingMode !== facing) facing = next;
  track.enabled = !c.cameraOff;
  if (old) c.local.removeTrack(old);
  c.local.addTrack(track);
  if (!c.sharing) await sender.replaceTrack(track);
  set({ local: new MediaStream(c.local.getTracks()) });
}

/** Replaces the outgoing camera track with a screen capture (video calls). */
export async function toggleScreenShare() {
  if (!canShareScreen) throw new Error('Screen sharing works from a computer browser or the desktop app. Phone browsers don’t allow web apps to capture the screen.');
  const c = useCall.getState().call;
  const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
  if (!c || !sender) return notify('Screen sharing is available in video calls.', 'error');
  if (c.sharing) {
    sender.track?.stop(); // ends the screen capture itself, not only its sending
    await sender.replaceTrack(c.local?.getVideoTracks()[0] ?? null);
    return set({ sharing: false });
  }
  const screen = await navigator.mediaDevices.getDisplayMedia({ video: true }).catch((e: DOMException) => {
    if (e.name === 'NotAllowedError') return null; // the person closed the picker
    throw e;
  });
  if (!screen) return;
  const track = screen.getVideoTracks()[0]!;
  if (!isLive(c.callId)) return track.stop();
  track.onended = () => void (useCall.getState().call?.sharing && toggleScreenShare());
  await sender.replaceTrack(track);
  set({ sharing: true });
}

async function end(outcome: Outcome, fromMe: boolean, note?: string) {
  const c = useCall.getState().call;
  if (c?.status === 'ended') return; // both sides hanging up must not log the call twice
  clearTimeout(ringTimer);
  ringtone?.stop();
  ringtone = null;
  pc?.getSenders().forEach((s) => s.track?.stop());
  pc?.close();
  pc = null;
  pendingOffer = null;
  c?.local?.getTracks().forEach((t) => t.stop());
  if (!c) return;
  useCall.setState({ call: { ...c, status: 'ended', note } });
  setTimeout(() => useCall.getState().call?.callId === c.callId && useCall.setState({ call: null }), note ? 2500 : 800);
  await recordCall(c.peer, fromMe, { video: c.video, outcome, durationSec: c.startedAt ? Math.round((Date.now() - c.startedAt) / 1000) : undefined });
}

/** Incoming call signalling (from the engine's message handler). */
export function handleCallSignal(rc: ReceivedContent) {
  const content = rc.content;
  if (content.t === 'groupcall') return void handleGroupSignal(rc, content);
  if (content.t !== 'call') return;
  // Stale signalling (e.g. delivered after a long offline period) is ignored.
  // The server already drops it after SIGNAL_TTL; this only allows for clocks that are set differently.
  if (Date.now() - content.sentAt > 10 * 60_000) return;
  const c = useCall.getState().call;

  if (rc.fromMe) {
    // Another of our devices answered or declined: stop ringing here.
    if (c && c.callId === content.callId && c.direction === 'in' && c.status === 'ringing' && (content.action === 'answer' || content.action === 'reject')) {
      useCall.setState({ call: null });
      ringtone?.stop();
      pendingOffer = null;
    }
    return;
  }

  switch (content.action) {
    case 'offer': {
      if (inCall()) return void signal(rc.fromUserId, content.callId, 'busy');
      pendingOffer = content.sdp ?? null;
      useCall.setState({ call: { callId: content.callId, peer: rc.fromUserId, video: !!content.video, direction: 'in', status: 'ringing', muted: false, cameraOff: false, sharing: false } });
      startRingtone();
      ringTimer = setTimeout(() => {
        if (useCall.getState().call?.callId === content.callId && useCall.getState().call?.status === 'ringing') void end('missed', false);
      }, 45_000);
      return;
    }
    case 'answer':
      if (c?.callId === content.callId && pc && content.sdp) {
        clearTimeout(ringTimer);
        set({ status: 'connecting' });
        void pc.setRemoteDescription({ type: 'answer', sdp: content.sdp }).catch(() => end('failed', true));
      }
      return;
    case 'reject':
      if (c?.callId === content.callId) void end('declined', true, 'Call declined');
      return;
    case 'busy':
      if (c?.callId === content.callId) void end('busy', true, 'Busy on another call');
      return;
    case 'hangup':
      if (c?.callId === content.callId) void end(c.status === 'active' ? 'completed' : c.direction === 'in' ? 'missed' : 'cancelled', c.direction === 'out');
      return;
  }
}

// ---------------- group calls (LiveKit SFU, E2EE) ----------------

type LkRoom = import('livekit-client').Room;
let room: LkRoom | null = null;

function handleGroupSignal(rc: ReceivedContent, content: Extract<Content, { t: 'groupcall' }>) {
  const g = useCall.getState().group;
  if (content.action === 'end') {
    if (g?.callId === content.callId && g.status === 'invited') useCall.setState({ group: null });
    return;
  }
  if (rc.fromMe || inCall() || !content.key) return;
  if (Date.now() - content.sentAt > 10 * 60_000) return;
  useCall.setState({ group: { groupId: content.groupId, callId: content.callId, key: content.key, video: !!content.video, status: 'invited', from: rc.fromUserId, participants: [], muted: false, cameraOff: false } });
}

export async function startGroupCall(groupId: string, video: boolean) {
  if (inCall()) throw new Error('You are already in a call.');
  if (!(await sfuAvailable())) throw new Error('Group calls need a LiveKit server, and none is configured on this CONNECT server (LIVEKIT_URL).');
  const callId = client.newId();
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const key = btoa(String.fromCharCode(...keyBytes));
  useCall.setState({ group: { groupId, callId, key, video, status: 'joining', participants: [], muted: false, cameraOff: false } });
  await client.sendToGroup(groupId, { t: 'groupcall', id: client.newId(), conversationWith: groupId, groupId, callId, action: 'start', key, video, sentAt: Date.now() }, { ttlSec: 600 });
  await joinGroupCall();
}

export async function joinGroupCall() {
  const g = useCall.getState().group;
  if (!g) return;
  useCall.setState({ group: { ...g, status: 'joining' } });
  try {
    const { url, token } = await client.api<{ url: string; token: string }>(`/calls/group/${g.groupId}/${g.callId}/token`, { method: 'POST' });
    const lk = await import('livekit-client');
    const keyProvider = new lk.ExternalE2EEKeyProvider();
    await keyProvider.setKey(g.key);
    room = new lk.Room({
      adaptiveStream: true,
      dynacast: true,
      encryption: { keyProvider, worker: new Worker(new URL('livekit-client/e2ee-worker', import.meta.url), { type: 'module' }) },
    });
    const refresh = () => {
      if (!room) return;
      const participants = [...room.remoteParticipants.values()].map((p) => ({
        id: p.identity,
        name: p.name || p.identity.split('.')[0]!,
        tracks: [...p.trackPublications.values()].map((t) => t.track?.mediaStreamTrack).filter((t): t is MediaStreamTrack => !!t),
      }));
      const cur = useCall.getState().group;
      if (cur) useCall.setState({ group: { ...cur, participants } });
    };
    room.on(lk.RoomEvent.TrackSubscribed, refresh).on(lk.RoomEvent.TrackUnsubscribed, refresh).on(lk.RoomEvent.ParticipantDisconnected, refresh).on(lk.RoomEvent.Disconnected, () => void leaveGroupCall());
    await room.setE2EEEnabled(true);
    await room.connect(url, token);
    await room.localParticipant.setMicrophoneEnabled(true);
    if (g.video) await room.localParticipant.setCameraEnabled(true);
    const local = new MediaStream([...room.localParticipant.trackPublications.values()].map((t) => t.track?.mediaStreamTrack).filter((t): t is MediaStreamTrack => !!t));
    const cur = useCall.getState().group;
    if (cur) useCall.setState({ group: { ...cur, status: 'active', local } });
    refresh();
  } catch (e) {
    await leaveGroupCall();
    throw e;
  }
}

export async function leaveGroupCall() {
  const r = room;
  room = null;
  useCall.setState({ group: null });
  await r?.disconnect().catch(() => undefined);
}

export async function toggleGroupMute() {
  const g = useCall.getState().group;
  if (!g || !room) return;
  await room.localParticipant.setMicrophoneEnabled(g.muted);
  useCall.setState({ group: { ...g, muted: !g.muted } });
}

export async function toggleGroupCamera() {
  const g = useCall.getState().group;
  if (!g || !room) return;
  await room.localParticipant.setCameraEnabled(g.cameraOff);
  useCall.setState({ group: { ...g, cameraOff: !g.cameraOff } });
}
