import { useEffect, useRef, useState } from 'react';
import { acceptCall, declineCall, hangUp, joinGroupCall, leaveGroupCall, toggleCamera, toggleGroupCamera, toggleGroupMute, toggleMute, toggleScreenShare, switchCamera, canShareScreen, useCall } from '../lib/calls';
import { errorText, notify, useApp } from '../lib/engine';
import { Avatar } from './kit';
import { IconMic, IconPhone, IconScreen, IconVideo } from './icons';

function Media({ stream, muted, className }: { stream?: MediaStream | MediaStreamTrack[]; muted?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.srcObject = stream ? (Array.isArray(stream) ? new MediaStream(stream) : stream) : null;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
}

function Elapsed({ since }: { since?: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!since) return null;
  const s = Math.floor((Date.now() - since) / 1000);
  return <>{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</>;
}

const roundBtn = 'flex h-12 w-12 items-center justify-center rounded-full transition-colors';

/** Full-screen call surface for 1:1 and group calls. */
export function CallOverlay() {
  const { call, group } = useCall();
  const conversations = useApp((s) => s.conversations);
  const hiddenUnlocked = useApp((s) => s.hiddenUnlocked);

  if (group) {
    const conv = conversations.find((c) => c.peer === group.groupId);
    if (group.status === 'invited') {
      return (
        <Banner>
          <div className="flex-1 text-sm">
            <div className="font-semibold">{conv?.name ?? 'Group'} — {group.video ? 'video' : 'voice'} call</div>
            <div className="text-xs opacity-70">End-to-end encrypted group call</div>
          </div>
          <button className="btn-primary" onClick={() => joinGroupCall().catch((e) => notify(errorText(e), 'error'))}>
            Join
          </button>
          <button className="btn-ghost" onClick={() => useCall.setState({ group: null })}>
            Dismiss
          </button>
        </Banner>
      );
    }
    return (
      <div className="fixed inset-0 z-50 flex animate-fade flex-col bg-[#050507] text-white">
        <div className="p-4 text-center text-sm">
          {conv?.name ?? 'Group call'} · {group.status === 'joining' ? 'Joining…' : `${group.participants.length + 1} in call`} · 🔒 E2EE
        </div>
        <div className="grid flex-1 auto-rows-fr grid-cols-1 gap-2 p-2 sm:grid-cols-2 lg:grid-cols-3">
          <Tile name="You" tracks={group.local} muted />
          {group.participants.map((p) => (
            <Tile key={p.id} userId={p.id.split('.')[0]} name={conversations.find((c) => c.peer === p.id.split('.')[0])?.name ?? p.name} tracks={p.tracks} />
          ))}
        </div>
        <Controls muted={group.muted} cameraOff={group.cameraOff} video={group.video} onMute={toggleGroupMute} onCamera={toggleGroupCamera} onHangUp={leaveGroupCall} />
      </div>
    );
  }

  if (!call) return null;
  const conv = conversations.find((c) => c.peer === call.peer);
  // Calls from hidden chats ring without revealing who is calling while hidden chats are locked.
  const name = conv?.hidden && !hiddenUnlocked ? 'CONNECT call' : (conv?.name ?? 'Unknown caller');
  const statusText = call.note ?? (call.status === 'ringing' ? (call.direction === 'in' ? `Incoming ${call.video ? 'video' : 'voice'} call` : 'Ringing…') : call.status === 'connecting' ? 'Connecting…' : call.status === 'ended' ? 'Call ended' : null);

  return (
    <div className="fixed inset-0 z-50 flex animate-fade flex-col items-center justify-between overflow-hidden bg-[radial-gradient(120%_80%_at_50%_0%,color-mix(in_oklab,var(--accent)_55%,#000)_0%,#050507_70%)] p-6 text-white">
      {call.video && call.remote && call.status === 'active' && <Media stream={call.remote} className="absolute inset-0 h-full w-full object-cover" />}
      {!call.video && call.remote && <Media stream={call.remote} className="hidden" />}
      <div className="relative mt-16 flex animate-rise flex-col items-center gap-3 text-center">
        {!(call.video && call.status === 'active') && <Avatar name={name} size={96} userId={conv?.hidden && !hiddenUnlocked ? undefined : call.peer} />}
        <div className="text-[30px] font-semibold tracking-[-0.03em] drop-shadow">{name}</div>
        <div className="text-[16px] opacity-80 drop-shadow">{statusText ?? <Elapsed since={call.startedAt} />}</div>
        <div className="mt-1 rounded-full bg-white/10 px-3 py-1 text-[12px] font-medium backdrop-blur">End-to-end encrypted</div>
      </div>
      {call.video && call.local && <Media stream={call.local} muted className="absolute bottom-32 right-4 h-44 w-32 rounded-[22px] border border-white/15 object-cover shadow-2xl sm:h-52 sm:w-40" />}
      {call.direction === 'in' && call.status === 'ringing' ? (
        <div className="relative mb-6 flex gap-16">
          <button className={`${roundBtn} !h-16 !w-16 bg-[#ef4444] hover:brightness-110`} onClick={() => void declineCall()} aria-label="Decline">
            <IconPhone className="rotate-[135deg]" />
          </button>
          <button className={`${roundBtn} !h-16 !w-16 bg-accent hover:brightness-110`} onClick={() => void acceptCall()} aria-label="Accept">
            {call.video ? <IconVideo /> : <IconPhone />}
          </button>
        </div>
      ) : call.status !== 'ended' ? (
        <Controls muted={call.muted} cameraOff={call.cameraOff} video={call.video} sharing={call.sharing} onMute={toggleMute} onCamera={toggleCamera} onShare={canShareScreen ? () => toggleScreenShare().catch((e) => notify(errorText(e), 'error')) : undefined} onFlip={canShareScreen ? undefined : () => switchCamera().catch((e) => notify(errorText(e), 'error'))} onHangUp={hangUp} />
      ) : (
        <div />
      )}
    </div>
  );
}

function Tile({ name, tracks, muted, userId }: { name: string; tracks?: MediaStream | MediaStreamTrack[]; muted?: boolean; userId?: string }) {
  const hasVideo = tracks && (Array.isArray(tracks) ? tracks : tracks.getTracks()).some((t) => t.kind === 'video');
  return (
    <div className="relative flex items-center justify-center overflow-hidden rounded-[24px] bg-ink-900">
      {tracks && <Media stream={tracks} muted={muted} className={hasVideo ? 'h-full w-full object-cover' : 'hidden'} />}
      {!hasVideo && <Avatar name={name} size={72} userId={userId} />}
      <span className="absolute bottom-3 left-3 rounded-full bg-black/45 px-2.5 py-1 text-[12px] font-medium backdrop-blur">{name}</span>
    </div>
  );
}

function Controls(p: { muted: boolean; cameraOff: boolean; video: boolean; sharing?: boolean; onMute: () => unknown; onCamera: () => unknown; onShare?: () => unknown; onFlip?: () => unknown; onHangUp: () => unknown }) {
  const toggle = (on: boolean) => `${roundBtn} ${on ? 'bg-white text-ink-900' : 'bg-white/15 hover:bg-white/25'}`;
  return (
    <div className="relative mb-6 flex items-center justify-center gap-3 rounded-full bg-white/10 p-3 backdrop-blur-2xl">
      <button className={toggle(p.muted)} onClick={() => void p.onMute()} aria-label={p.muted ? 'Unmute' : 'Mute'} title={p.muted ? 'Unmute' : 'Mute'}>
        <IconMic />
      </button>
      {p.video && (
        <button className={toggle(p.cameraOff)} onClick={() => void p.onCamera()} aria-label={p.cameraOff ? 'Turn camera on' : 'Turn camera off'}>
          <IconVideo />
        </button>
      )}
      {p.onShare && p.video && (
        <button className={toggle(!!p.sharing)} onClick={() => void p.onShare!()} aria-label="Share screen" title="Share screen">
          <IconScreen />
        </button>
      )}
      {p.onFlip && p.video && (
        <button className={toggle(false)} onClick={() => void p.onFlip!()} disabled={p.cameraOff} aria-label="Switch camera" title="Switch camera">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1.4-2h5.8l1.4 2h1.2A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
            <path d="M9 12.2a3 3 0 0 1 5.2-1.7M15 13.3a3 3 0 0 1-5.2 1.7" />
            <path d="M14.4 8.6v2h-2M9.6 16.9v-2h2" />
          </svg>
        </button>
      )}
      <button className={`${roundBtn} !h-14 !w-14 bg-[#ef4444] hover:brightness-110`} onClick={() => void p.onHangUp()} aria-label="End call">
        <IconPhone className="rotate-[135deg]" />
      </button>
    </div>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return <div className="fixed left-1/2 top-4 z-50 flex w-[min(28rem,92vw)] -translate-x-1/2 items-center gap-3 rounded-[24px] bg-ink-900 p-3 text-white shadow-[0_24px_60px_-16px_rgba(0,0,0,0.5)] animate-pop dark:bg-ink-800">{children}</div>;
}
