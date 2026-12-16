import type { IceConfig } from '@connect/protocol';
import { client } from './engine';
import { onLiveSignal, sendLiveSignal } from './gameplay';

/**
 * A live link between the players of a real-time game: one WebRTC peer connection to each other player,
 * each with an unreliable channel (positions, many times a second: a late one is worthless) and a
 * reliable one (hits, kills, round changes).
 *
 * Security: the offer and answer, which carry each side's DTLS certificate fingerprint, travel inside
 * end-to-end encrypted chat messages, so the channel's keys are agreed between the two players' devices
 * and the server never sees the game traffic. ICE uses the same STUN/TURN settings as calls.
 *
 * If a direct channel can't be opened (strict networks, no TURN configured), messages go through the
 * encrypted chat instead, at a few updates a second: slower, but the match still works.
 */
export type LiveMsg = Record<string, unknown>;
export type LinkState = 'connecting' | 'direct' | 'relay';

export interface LiveLink {
  peers: string[];
  send(msg: LiveMsg, reliable?: boolean): void;
  on(fn: (from: string, msg: LiveMsg) => void): () => void;
  state(): Record<string, LinkState>;
  onState(fn: () => void): () => void;
  close(): void;
}

let ice: Promise<IceConfig> | null = null;
const iceConfig = () => (ice ??= client.api<IceConfig>('/calls/ice').catch(() => ({ iceServers: [] }) as unknown as IceConfig));

interface Peer {
  id: string;
  pc: RTCPeerConnection | null;
  u: RTCDataChannel | null;
  r: RTCDataChannel | null;
  state: LinkState;
  attempt: number;
  timer?: ReturnType<typeof setTimeout>;
  /** Relay: the newest unreliable message waiting to go, and when the last one went. */
  pending: LiveMsg | null;
  lastRelay: number;
}

export function openLiveLink(session: string, me: string, others: string[]): LiveLink {
  const subs = new Set<(from: string, msg: LiveMsg) => void>();
  const stateSubs = new Set<() => void>();
  const peers = new Map<string, Peer>(others.map((id) => [id, { id, pc: null, u: null, r: null, state: 'connecting', attempt: 0, pending: null, lastRelay: 0 }]));
  let closed = false;
  const deliver = (from: string, msg: LiveMsg) => subs.forEach((f) => f(from, msg));
  const changed = () => stateSubs.forEach((f) => f());

  const wire = (p: Peer, ch: RTCDataChannel) => {
    ch.onmessage = (e) => {
      try {
        deliver(p.id, JSON.parse(String(e.data)) as LiveMsg);
      } catch {
        /* ignore */
      }
    };
    ch.onopen = () => {
      if (p.u?.readyState === 'open' && p.r?.readyState === 'open' && p.state !== 'direct') {
        p.state = 'direct';
        clearTimeout(p.timer);
        changed();
      }
    };
    ch.onclose = () => {
      if (!closed && p.state === 'direct') {
        p.state = 'relay';
        changed();
        retry(p);
      }
    };
  };

  const gathered = (pc: RTCPeerConnection) =>
    new Promise<void>((res) => {
      if (pc.iceGatheringState === 'complete') return res();
      const t = setTimeout(res, 2500);
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && (clearTimeout(t), res()));
    });

  const newPc = async (p: Peer) => {
    p.pc?.close();
    const pc = new RTCPeerConnection({ iceServers: (await iceConfig()).iceServers });
    p.pc = pc;
    pc.ondatachannel = (e) => {
      if (e.channel.label === 'u') p.u = e.channel;
      else p.r = e.channel;
      wire(p, e.channel);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && p.pc === pc) fallback(p);
    };
    return pc;
  };

  // The player with the smaller id makes the offer, so two offers never cross.
  const offer = async (p: Peer) => {
    if (closed) return;
    p.attempt++;
    const pc = await newPc(p);
    p.u = pc.createDataChannel('u', { ordered: false, maxRetransmits: 0 });
    p.r = pc.createDataChannel('r', { ordered: true });
    wire(p, p.u);
    wire(p, p.r);
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    sendLiveSignal({ rtc: 'offer', to: p.id, n: p.attempt, sdp: pc.localDescription?.sdp });
    clearTimeout(p.timer);
    p.timer = setTimeout(() => p.state !== 'direct' && fallback(p), 9000);
  };

  const fallback = (p: Peer) => {
    if (closed || p.state === 'direct') return;
    if (p.state !== 'relay') ((p.state = 'relay'), changed());
    retry(p);
  };
  const retry = (p: Peer) => {
    if (closed || p.attempt >= 3 || me > p.id) return;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => void offer(p), 4000);
  };

  const off = onLiveSignal(session, (from, data) => {
    const p = peers.get(from);
    if (!p || closed) return;
    if (data.relay && typeof data.relay === 'object') return deliver(from, data.relay as LiveMsg);
    if (data.to !== me || typeof data.sdp !== 'string') return;
    if (data.rtc === 'offer') {
      void (async () => {
        const pc = await newPc(p);
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp as string });
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc);
        sendLiveSignal({ rtc: 'answer', to: from, n: data.n, sdp: pc.localDescription?.sdp });
        clearTimeout(p.timer);
        p.timer = setTimeout(() => p.state !== 'direct' && fallback(p), 9000);
      })().catch(() => fallback(p));
    } else if (data.rtc === 'answer' && p.pc && p.pc.signalingState === 'have-local-offer' && data.n === p.attempt) {
      void p.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp }).catch(() => fallback(p));
    }
  });

  for (const p of peers.values()) {
    if (me < p.id) void offer(p).catch(() => fallback(p));
    else p.timer = setTimeout(() => p.state !== 'direct' && fallback(p), 12000);
  }

  // Relay pump: the newest state per peer, a few times a second, through the encrypted chat.
  const pump = setInterval(() => {
    const now = Date.now();
    const batch: LiveMsg[] = [];
    for (const p of peers.values()) if (p.state !== 'direct' && p.pending && now - p.lastRelay > 350) ((p.lastRelay = now), batch.push(p.pending), (p.pending = null));
    // every relayed peer gets the same broadcast state, so one message is enough
    if (batch.length) sendLiveSignal({ relay: batch[0] });
  }, 120);

  return {
    peers: others,
    send(msg, reliable) {
      const text = JSON.stringify(msg);
      let relayed = false;
      for (const p of peers.values()) {
        const ch = reliable ? p.r : p.u;
        if (p.state === 'direct' && ch?.readyState === 'open') {
          try {
            ch.send(text);
            continue;
          } catch {
            /* fall through to relay */
          }
        }
        if (reliable) {
          if (!relayed) sendLiveSignal({ relay: msg });
          relayed = true;
        } else p.pending = msg;
      }
    },
    on(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    state: () => Object.fromEntries([...peers.values()].map((p) => [p.id, p.state])),
    onState(fn) {
      stateSubs.add(fn);
      return () => void stateSubs.delete(fn);
    },
    close() {
      closed = true;
      off();
      clearInterval(pump);
      for (const p of peers.values()) {
        clearTimeout(p.timer);
        p.pc?.close();
      }
    },
  };
}
