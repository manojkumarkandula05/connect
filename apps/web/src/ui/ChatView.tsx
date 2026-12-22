import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { actions, callLabel, client, errorText, memberName, notify, preview, useApp } from '../lib/engine';
import { startCall, startGroupCall } from '../lib/calls';
import { ConversationPicker, Modal } from './Pickers';
import { GroupInfo } from './Groups';
import { AttachmentView, ViewOnceBadge, VoiceRecorder } from './Media';
import { MessageFocus, ReactionPill, ReplyQuote, SwipeReplyHint, jumpToMessage, useMessageGestures, type MessageAction } from './MessageActions';
import type { LocalMessage } from '../lib/idb';
import { Avatar, Group, Row, Sheet, Segmented, Switch } from './kit';
import { useChatWallpaper, WallpaperLayer, WallpaperSheet } from './Wallpaper';
import { games } from '../lib/gameplay';
import { gameName } from '../games/meta';
import { GameArt } from '../games/GameArt';
import { IconImage, IconBell, IconBellOff, IconTrash, IconUserX, IconMoreV, IconAlert, IconArchive, IconBack, IconCheck, IconChecks, IconClock, IconEye, IconLock, IconMic, IconPaperclip, IconPhone, IconPin, IconPlus, IconSearch, IconSend, IconShield, IconTimer, IconUser, IconUsers, IconVideo, IconX, IconReply, IconCopy, IconForward, IconEdit, IconGlobe, IconSmilePlus } from './icons';

/** Messages drawn at first and per step back. A long chat stays fast, and older ones appear while scrolling up. */
const PAGE = 100;

const CATEGORIES = ['', 'Personal', 'Work', 'Family', 'Other'];

const TIMERS: [number, string][] = [
  [0, 'Off'],
  [30, '30 seconds'],
  [300, '5 minutes'],
  [3600, '1 hour'],
  [86400, '1 day'],
  [604800, '1 week'],
];

function dayKey(ts: number) {
  return new Date(ts).toDateString();
}
function dayLabel(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}

function lastSeenLabel(p?: { online: boolean; lastSeen: number | null }) {
  if (!p) return '';
  if (p.online) return 'online';
  if (!p.lastSeen) return '';
  // Shown instead of "last seen": the time they went offline.
  const d = new Date(p.lastSeen);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(p.lastSeen).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `busy since ${time}`;
  if (days === 1) return `busy since yesterday, ${time}`;
  if (days < 7) return `busy since ${d.toLocaleDateString([], { weekday: 'long' })}, ${time}`;
  return `busy since ${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

export function ChatView({ peer }: { peer: string }) {
  const { messages, conversations, typing, presence, me, identityWarnings } = useApp();
  const conv = conversations.find((c) => c.peer === peer);
  const [text, setText] = useState(conv?.draft ?? '');
  const [replyTo, setReplyTo] = useState<LocalMessage | null>(null);
  const [editing, setEditing] = useState<LocalMessage | null>(null);
  const [menu, setMenu] = useState(false);
  const [nicknaming, setNicknaming] = useState(false);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const wall = useChatWallpaper(peer);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [recording, setRecording] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [scheduleAt, setScheduleAt] = useState<number | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [info, setInfo] = useState(false);
  const isGroup = !!conv?.isGroup;
  const pinned = messages.filter((m) => m.pinned && !m.deleted).at(-1);

  async function call(video: boolean) {
    try {
      if (isGroup) await startGroupCall(peer, video);
      else await startCall(peer, video);
    } catch (e) {
      notify(errorText(e), 'error');
    }
  }

  const [staged, setStaged] = useState<File[] | null>(null);
  /** Photos and videos get a short review sheet (caption, view once); other files go straight out. */
  function pickFiles(files: File[]) {
    if (!files.length) return;
    if (files.some((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))) setStaged(files);
    else void sendFiles(files);
  }
  async function sendFiles(files: Iterable<File>, opts: { viewOnce?: boolean; caption?: string } = {}) {
    const caption = opts.caption ?? text.trim();
    let first = true;
    for (const f of files) {
      try {
        await actions.sendFile(peer, f, first ? caption : '', { viewOnce: opts.viewOnce });
        if (first && caption) setText('');
        first = false;
      } catch (e) {
        notify(`${f.name}: ${errorText(e)}`, 'error');
      }
    }
  }
  const typingSent = useRef(0);

  useEffect(() => {
    setText(useApp.getState().conversations.find((c) => c.peer === peer)?.draft ?? '');
    setReplyTo(null);
    setEditing(null);
    setScheduleAt(null);
  }, [peer]);
  const atBottom = useRef(true);
  const [away, setAway] = useState(false);
  const [fresh, setFresh] = useState(0);
  const last = messages.at(-1);
  const seenLast = useRef<string | undefined>(undefined);
  const toBottom = (smooth = false) => {
    const list = endRef.current?.parentElement;
    list?.scrollTo({ top: list.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setFresh(0);
  };
  useLayoutEffect(() => {
    if (!last || last.id === seenLast.current) return;
    // Follow new messages, unless the person is reading further up: then only a button tells them.
    if (!seenLast.current || atBottom.current || last.fromMe) toBottom();
    else if (messages.some((m) => m.id === seenLast.current)) setFresh((n) => n + 1);
    seenLast.current = last.id;
  }, [last?.id]);

  // Older messages are drawn only when needed.
  const [skipState, setSkip] = useState<number | null>(null);
  const skip = skipState ?? Math.max(0, messages.length - PAGE);
  const keepFromEnd = useRef<number | null>(null);
  useEffect(() => {
    if (skipState === null && messages.length) setSkip(Math.max(0, messages.length - PAGE));
  }, [messages.length, skipState]);
  useLayoutEffect(() => {
    const list = endRef.current?.parentElement;
    if (list && keepFromEnd.current !== null) list.scrollTop = list.scrollHeight - keepFromEnd.current;
    keepFromEnd.current = null;
  }, [skipState]);
  const showOlder = () => {
    const list = endRef.current?.parentElement;
    if (!list || skip === 0 || keepFromEnd.current !== null) return;
    keepFromEnd.current = list.scrollHeight - list.scrollTop;
    setSkip(Math.max(0, skip - PAGE));
  };
  useEffect(() => {
    const onJump = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const i = useApp.getState().messages.findIndex((m) => m.id === id);
      if (i < 0) return;
      setShowSearch(false);
      setSearch('');
      setSkip((s) => Math.min(s ?? Infinity, Math.max(0, i - 20)));
      setTimeout(() => document.getElementById(`msg-${id}`) && jumpToMessage(id), 60);
    };
    window.addEventListener('connect:jump', onJump);
    return () => window.removeEventListener('connect:jump', onJump);
  }, []);

  useEffect(() => {
    // When the keyboard opens (the visible area shrinks), keep the newest message in view if it was in view, like WhatsApp.
    const list = endRef.current?.parentElement;
    const vv = window.visualViewport;
    if (!list || !vv) return;
    const onScroll = () => {
      const gap = list.scrollHeight - list.scrollTop - list.clientHeight;
      atBottom.current = gap < 80;
      setAway(gap > 400);
      if (atBottom.current) setFresh(0);
    };
    const onResize = () => {
      if (atBottom.current) requestAnimationFrame(() => (list.scrollTop = list.scrollHeight));
    };
    list.addEventListener('scroll', onScroll, { passive: true });
    vv.addEventListener('resize', onResize);
    return () => {
      list.removeEventListener('scroll', onScroll);
      vv.removeEventListener('resize', onResize);
    };
  }, [peer]);
  /** Whether the text was typed on this device. Only then is it saved as the draft: two devices would otherwise keep overwriting each other. */
  const typed = useRef(false);
  useEffect(() => {
    // Draft persistence (debounced).
    if (!typed.current || editing) return;
    const save = () => (useApp.getState().conversations.find((c) => c.peer === peer)?.draft ?? '') !== text && void actions.saveDraft(peer, text);
    const t = setTimeout(save, 600);
    return () => clearTimeout(t);
  }, [text, peer, editing]);
  const latestText = useRef(text);
  latestText.current = editing ? '' : text;
  useEffect(
    // Leaving the chat within that moment must not lose what was typed.
    () => () => {
      const c = useApp.getState().conversations.find((x) => x.peer === peer);
      if (typed.current && c && latestText.current && latestText.current !== (c.draft ?? '')) void actions.saveDraft(peer, latestText.current);
    },
    [peer],
  );
  useEffect(() => {
    // A draft written on another device shows up here while nothing is being typed.
    if (!typed.current && !editing) setText(conv?.draft ?? '');
  }, [conv?.draft]);
  useLayoutEffect(() => {
    // Browsers that can't grow the message box by themselves (Firefox, older iPhones).
    const el = inputRef.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, recording]);

  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const q = search.toLowerCase();
  const shown = search ? messages.filter((m) => m.body.toLowerCase().includes(q) || (m.attachment ?? m.pendingAttachment)?.name.toLowerCase().includes(q) || m.attachment?.transcript?.toLowerCase().includes(q)) : messages.slice(skip);

  /** What is in the box right now, also between two taps that are too quick for the screen to update. */
  const box = useRef(text);
  box.current = text;
  async function submit() {
    const body = box.current.trim();
    if (!body) return;
    box.current = '';
    // Cleared first: a second tap has nothing left to send, and typing can go on at once.
    typed.current = false;
    setText('');
    setEditing(null);
    setReplyTo(null);
    setScheduleAt(null);
    try {
      if (editing) await actions.edit(editing, body);
      else await actions.sendText(peer, body, { ...(replyTo ? { replyTo: replyTo.id } : {}), ...(scheduleAt ? { scheduleAt } : {}) });
      if (scheduleAt && !editing) notify(`Scheduled for ${new Date(scheduleAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`);
    } catch (e) {
      setText((t) => t || body);
      notify(errorText(e), 'error');
    }
    typingSent.current = 0;
    client.sendTyping(peer, false, isGroup ? peer : undefined);
  }

  function onType(v: string) {
    typed.current = true;
    setText(v);
    if (Date.now() - typingSent.current > 3000 && v) {
      typingSent.current = Date.now();
      client.sendTyping(peer, true, isGroup ? peer : undefined);
    }
  }

  if (!conv) return null;
  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) (e.preventDefault(), setDragging(true));
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        pickFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {wall && <WallpaperLayer wp={wall} />}
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex animate-fade items-center justify-center rounded-[24px] border-2 border-dashed border-accent/60 bg-accent/10 text-[15px] font-semibold text-accent backdrop-blur-md">
          Drop to send — files are encrypted on this device first
        </div>
      )}
      <header className="absolute inset-x-0 top-0 z-20 flex items-center gap-1 border-b border-ink-100 bg-white/95 px-2 pb-2 pt-[max(env(safe-area-inset-top),10px)] backdrop-blur-xl dark:border-white/[0.06] dark:bg-ink-950/95 md:px-3">
        <button className="icon-btn md:hidden" onClick={() => actions.openChat(null)} aria-label="Back">
          <IconBack width={24} height={24} />
        </button>
        <button className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-1.5 py-1 text-left transition hover:bg-ink-50 dark:hover:bg-white/[0.03]" onClick={() => setMenu(true)} aria-label="Chat details">
          <Avatar name={conv.name} size={42} online={!isGroup && presence[peer]?.online} userId={isGroup ? undefined : peer} zoom />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[16px] font-medium tracking-[-0.01em]">{conv.name}</div>
            <div className={`truncate text-[12.5px] ${typing[peer] ? 'text-accent' : 'text-ink-400'}`}>
              {typing[peer] ? 'Typing…' : isGroup ? (conv.left ? 'You left this group' : `${conv.members?.length ?? 0} members`) : presence[peer]?.activity && gameName(presence[peer]!.activity!) ? <span className="text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">🎮 playing {gameName(presence[peer]!.activity!)}…</span> : presence[peer]?.online ? 'Online' : lastSeenLabel(presence[peer]) || 'Tap for info'}
            </div>
          </div>
          {conv.timer ? (
            <span className="flex items-center gap-1 rounded-full bg-ink-50 px-2 py-0.5 text-[11px] font-medium text-ink-600 dark:bg-white/10 dark:text-ink-300" title="Disappearing messages on">
              <IconTimer width={12} height={12} /> {TIMERS.find(([s]) => s === conv.timer)?.[1] ?? `${conv.timer}s`}
            </span>
          ) : null}
        </button>
        {!conv.left && (
          <>
            <button className="icon-btn" onClick={() => call(false)} aria-label="Voice call" title={isGroup ? 'Group voice call' : 'Voice call'}>
              <IconPhone width={20} height={20} />
            </button>
            <button className="icon-btn" onClick={() => call(true)} aria-label="Video call" title={isGroup ? 'Group video call' : 'Video call'}>
              <IconVideo width={22} height={22} />
            </button>
          </>
        )}
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Chat options">
          <IconMoreV width={22} height={22} />
        </button>
      </header>
      {nicknaming && <NicknameSheet peer={peer} nickname={conv.nickname ?? ''} realName={conv.realName ?? conv.name} onClose={() => setNicknaming(false)} />}
      {menu && (
        <Sheet title={conv.name} onClose={() => setMenu(false)}>
          <div className="mb-5 flex flex-col items-center">
            <Avatar name={conv.name} size={84} userId={isGroup ? undefined : peer} zoom />
            <div className="mt-3 text-[20px] font-semibold tracking-tight">{conv.name}</div>
            {conv.realName && <div className="text-[13.5px] muted">~{conv.realName}</div>}
            <div className="text-[14px] muted">{isGroup ? `${conv.members?.length ?? 0} members` : conv.phone ?? lastSeenLabel(presence[peer])}</div>
            {!conv.left && (
              <div className="mt-4 grid w-full grid-cols-3 gap-2">
                {[
                  ['Audio', <IconPhone key="a" width={20} height={20} />, () => (setMenu(false), call(false))],
                  ['Video', <IconVideo key="v" width={21} height={21} />, () => (setMenu(false), call(true))],
                  ['Search', <IconSearch key="s" width={20} height={20} />, () => (setShowSearch(true), setMenu(false))],
                ].map(([label, icon, fn]) => (
                  <button key={label as string} onClick={fn as () => void} className="flex flex-col items-center gap-1.5 rounded-[18px] border border-ink-100 py-3 text-[12.5px] text-ink-700 transition hover:bg-ink-50 active:scale-95 dark:border-white/10 dark:text-ink-200 dark:hover:bg-white/[0.04]">
                    {icon as React.ReactNode}
                    {label as string}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Group>
            <Row icon={<IconImage width={17} height={17} />} title="Wallpaper" detail="Presets or your own photo · syncs to your devices" chevron onClick={() => (setWallpaperOpen(true), setMenu(false))} />
            {isGroup && <Row icon={<IconUsers width={17} height={17} />} tint="#0a84ff" title="Group info & members" onClick={() => (setInfo(true), setMenu(false))} />}
            {!isGroup && (
              <Row
                icon={<IconEdit width={17} height={17} />}
                tint="#bf5af2"
                title={conv.nickname ? 'Change nickname' : 'Add nickname'}
                detail={conv.nickname ? `Only you see "${conv.nickname}"` : 'A name only you will see'}
                chevron
                onClick={() => (setNicknaming(true), setMenu(false))}
              />
            )}
            {!conv.left && <Row icon={<IconUser width={17} height={17} />} tint="#34c759" title="Share a contact" onClick={() => (setSharing(true), setMenu(false))} />}
            <Row icon={conv.muted ? <IconBell width={17} height={17} /> : <IconBellOff width={17} height={17} />} title={conv.muted ? 'Unmute' : 'Mute'} detail={conv.muted ? undefined : 'No sounds or notifications on this device'} onClick={() => actions.setMuted(peer, !conv.muted)} />
            <Row icon={<IconPin width={17} height={17} />} tint="#ff9f0a" title={conv.pinned ? 'Unpin chat' : 'Pin chat'} onClick={() => (actions.setFlags(peer, { pinned: !conv.pinned }), setMenu(false))} />
            <Row icon={<IconArchive width={17} height={17} />} tint="#8e8e93" title={conv.archived ? 'Unarchive' : 'Archive'} onClick={() => (actions.setFlags(peer, { archived: !conv.archived }), actions.openChat(null))} />
            <Row icon={<IconEye width={17} height={17} />} tint="#5e5ce6" title={conv.hidden ? 'Unhide chat' : 'Hide chat'} detail={conv.hidden ? undefined : 'Moves it behind your app PIN'} onClick={() => (actions.setFlags(peer, { hidden: !conv.hidden }), actions.openChat(null))} />
            {!isGroup && <Row icon={<IconShield width={17} height={17} />} tint="#ef4444" title={conv.emergencyContact ? 'Remove emergency contact' : 'Make emergency contact'} onClick={() => actions.setFlags(peer, { emergencyContact: !conv.emergencyContact })} />}
          </Group>
          <Group title="Disappearing messages">
            <div className="p-3">
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
                {TIMERS.map(([sec, label]) => (
                  <button key={sec} onClick={() => actions.setTimer(peer, sec)} className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold transition ${(conv.timer ?? 0) === sec ? 'bg-accent text-white' : 'bg-black/[0.05] dark:bg-white/[0.08]'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </Group>
          <Group title="Folder">
            <div className="p-3">
              <Segmented label="Folder" value={conv.category ?? ''} options={CATEGORIES.map((c) => [c, c || 'None'] as const)} onChange={(c) => actions.setCategory(peer, c)} />
            </div>
          </Group>
          <Group>
            <Row danger icon={<IconTrash width={17} height={17} />} title="Delete chat" detail="From this device only" onClick={() => confirm(`Delete this chat with ${conv.name} from this device? This can't be undone.`) && (setMenu(false), void actions.deleteChat(peer))} />
          </Group>
          {!isGroup && (
            <Group>
              <Row
                danger
                icon={<IconUserX width={17} height={17} />}
                title="Block"
                detail="They won't be told."
                onClick={async () => {
                  if (confirm('Block this person? They will not be told.')) {
                    await client.api(`/users/me/blocks/${peer}`, { method: 'PUT' }).then(
                      () => notify('Blocked. You can undo this in Settings → Privacy → Blocked people.'),
                      (e) => notify(errorText(e), 'error'),
                    );
                  }
                  setMenu(false);
                }}
              />
            </Group>
          )}
        </Sheet>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-[calc(max(env(safe-area-inset-top),8px)+58px)] z-10 flex flex-col items-center gap-2 px-3 pt-2 [&>*]:pointer-events-auto">
      {identityWarnings[peer] && (
        <div className="w-full max-w-xl animate-pop rounded-2xl border border-amber-400/40 bg-amber-50/95 px-4 py-2.5 text-[13px] text-amber-900 shadow-lg backdrop-blur dark:bg-amber-950/90 dark:text-amber-100">
          {conv.name}'s security code changed. This happens when they reinstall or add a device. Verify it with them if you were not expecting this.
        </div>
      )}
      {pinned && (
        <button className="glass flex w-full max-w-xl animate-pop items-center gap-2.5 rounded-2xl border hairline px-4 py-2.5 text-left text-[13px] shadow-[0_8px_24px_-12px_rgba(0,0,0,0.25)]" onClick={() => jumpToMessage(pinned.id)}>
          <IconPin width={15} height={15} className="shrink-0 text-accent" />
          <span className="truncate">
            <span className="font-semibold">Pinned · </span>
            {pinned.body || (pinned.attachment ?? pinned.pendingAttachment)?.name || pinned.contact?.name || 'message'}
          </span>
        </button>
      )}
      {wallpaperOpen && <WallpaperSheet peer={peer} onClose={() => setWallpaperOpen(false)} />}
      {info && <GroupInfo peer={peer} onClose={() => setInfo(false)} />}
      {sharing && (
        <ConversationPicker
          title="Share a contact"
          filter={(c) => !c.isGroup && c.peer !== peer}
          onPick={async ([c]) => c && (await actions.shareContact(peer, { userId: c.peer, name: c.name, phone: c.phone }))}
          onClose={() => setSharing(false)}
        />
      )}
      {staged && (
        <SendMediaSheet
          files={staged}
          allowViewOnce={!isGroup}
          initialCaption={text.trim()}
          onClose={() => setStaged(null)}
          onSend={(viewOnce, caption) => {
            const files = staged;
            setStaged(null);
            if (caption === text.trim()) setText('');
            void sendFiles(files, { viewOnce, caption });
          }}
        />
      )}
      {scheduling && (
        <SchedulePicker
          onPick={(t) => {
            setScheduleAt(t);
            setScheduling(false);
          }}
          onClose={() => setScheduling(false)}
        />
      )}
      {showSearch && (
        <div className="glass flex w-full max-w-xl animate-pop items-center gap-2 rounded-2xl border hairline p-1.5 shadow-lg">
          <input className="input !rounded-xl !py-2" autoFocus placeholder="Search messages" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="icon-btn" onClick={() => (setShowSearch(false), setSearch(''))} aria-label="Close search">
            <IconX />
          </button>
        </div>
      )}
      </div>

      <div onScroll={(e) => !search && e.currentTarget.scrollTop < 300 && showOlder()} className={`relative flex-1 space-y-2 overflow-y-auto px-4 ${wall ? '' : 'bg-white dark:bg-ink-950'} pb-4 pt-[calc(max(env(safe-area-inset-top),10px)+74px)] md:px-7`} style={{ paddingTop: pinned || showSearch || identityWarnings[peer] ? 'calc(max(env(safe-area-inset-top),8px) + 128px)' : undefined }}>
        <p className={`mx-auto mb-4 mt-1 flex max-w-xs items-center justify-center gap-1.5 px-3 py-1 text-center text-[12px] leading-snug ${wall ? 'w-fit rounded-2xl bg-white/85 py-1.5 text-ink-500 backdrop-blur-md dark:bg-ink-900/80 dark:text-ink-300' : 'text-ink-400'}`}>
          <IconLock width={12} height={12} className="shrink-0" />{isGroup ? 'Messages and calls are end-to-end encrypted. Only members of this group can read them.' : `Messages are end-to-end encrypted. Only you and ${conv.name} can read them.`}</p>
        {shown.map((m, i) => (
          <Fragment key={m.id}>
            {(i === 0 || dayKey(shown[i - 1]!.sentAt) !== dayKey(m.sentAt)) && <div className="py-3 text-center"><span className={`text-[13px] text-ink-500 dark:text-ink-400 ${wall ? 'rounded-full bg-white/85 px-3 py-1 backdrop-blur-md dark:bg-ink-900/80 dark:text-ink-200' : ''}`}>{dayLabel(m.sentAt)}</span></div>}
          <Bubble key={m.id} m={m} onWall={!!wall} isGroup={isGroup} replied={m.replyTo ? byId.get(m.replyTo) : undefined} meId={me?.id ?? ''} onReply={() => (setReplyTo(m), setEditing(null), requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[placeholder="Message"]')?.focus()))} onEdit={() => (setEditing(m), setText(m.body))} />
          </Fragment>
        ))}
        {search && shown.length === 0 && <p className="text-center text-sm muted">No messages match.</p>}
        <div ref={endRef} />
      </div>
      {(away || fresh > 0) && !search && (
        <div className="relative z-10 h-0">
          <button className="absolute bottom-2 right-4 flex h-11 min-w-11 animate-pop items-center justify-center gap-1.5 rounded-full border border-ink-100 bg-white px-3 text-[13px] font-semibold shadow-[0_8px_24px_-10px_rgba(0,0,0,0.35)] active:scale-95 dark:border-white/10 dark:bg-ink-800 md:right-7" onClick={() => toBottom(true)} aria-label={fresh ? `${fresh} new messages, go to the newest` : 'Go to the newest message'}>
            {fresh > 0 && <span>{fresh} new</span>}
            <IconBack width={18} height={18} className="-rotate-90" />
          </button>
        </div>
      )}

      <footer className={`relative px-3 ${wall ? '' : 'bg-white dark:bg-ink-950'} pb-[max(env(safe-area-inset-bottom),12px)] pt-2 md:px-6 md:pb-5`}>
        {conv.left && <p className="py-2 text-center text-sm muted">You can't send messages to this group because you're no longer a member.</p>}
        {scheduleAt && !editing && (
          <div className="mb-2 flex animate-pop items-center justify-between rounded-2xl bg-accent/10 px-4 py-2.5 text-[13px] font-medium text-ink-800 dark:text-ink-100">
            <span className="flex items-center gap-2"><IconClock width={14} height={14} /> Sends {new Date(scheduleAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <button onClick={() => setScheduleAt(null)} aria-label="Cancel scheduling">
              <IconX width={14} height={14} />
            </button>
          </div>
        )}
        {(replyTo || editing) && (
          <div className="mb-2 flex animate-pop items-center gap-3 overflow-hidden rounded-[16px] bg-ink-50 pr-3 dark:bg-white/[0.06]">
            <span className="w-[4px] self-stretch bg-accent" />
            <span className="min-w-0 flex-1 py-2">
              <span className="block truncate text-[13px] font-semibold text-[color-mix(in_oklab,var(--accent)_72%,black)] dark:text-accent">
                {editing ? 'Edit message' : replyTo!.fromMe ? 'You' : isGroup ? memberName(peer, replyTo!.from) : conv.name}
              </span>
              <span className="block truncate text-[13.5px] muted">{(editing ?? replyTo)!.body.slice(0, 120) || preview((editing ?? replyTo)!)}</span>
            </span>
            <button onClick={() => (setReplyTo(null), setEditing(null), editing && setText(''))} aria-label="Cancel">
              <IconX width={14} height={14} />
            </button>
          </div>
        )}
        {conv.left ? null : recording ? (
          <VoiceRecorder
            onCancel={() => setRecording(false)}
            onSend={async (blob, meta) => {
              setRecording(false);
              const ext = meta.mime.includes('ogg') ? 'ogg' : meta.mime.includes('mp4') ? 'm4a' : 'webm';
              try {
                await actions.sendFile(peer, {
                  blob,
                  meta: { kind: 'voice', mime: meta.mime, name: `voice-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, size: blob.size, durationMs: meta.durationMs, waveform: meta.waveform },
                });
              } catch (e) {
                notify(errorText(e), 'error');
              }
            }}
          />
        ) : (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            // Keep the keyboard open after sending, like WhatsApp: the cursor stays in the message box.
            const typing = document.activeElement === inputRef.current;
            void submit();
            if (typing) inputRef.current?.focus();
          }}
        >
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) pickFiles(Array.from(e.target.files));
              e.target.value = '';
            }}
          />
          <div className="flex min-h-[52px] flex-1 items-end gap-1 rounded-[26px] border border-ink-200 bg-white py-1 pl-1.5 pr-1 transition duration-300 focus-within:border-accent focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_12%,transparent)] dark:border-white/10 dark:bg-white/[0.04]">
            <button type="button" className="icon-btn !h-11 !w-11 !text-ink-600 transition-transform hover:rotate-90 dark:!text-ink-300" onClick={() => fileInput.current?.click()} aria-label="Attach files" title="Attach (encrypted)" disabled={!!editing}>
              <IconPlus width={22} height={22} />
            </button>
            <textarea
              ref={inputRef}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files);
                if (files.length) {
                  e.preventDefault();
                  pickFiles(files);
                }
              }}
              rows={1}
              className="field-sizing-content max-h-40 min-h-11 w-full resize-none bg-transparent px-1 py-[11px] text-[15.5px] leading-[1.4] caret-accent outline-none placeholder:text-ink-400"
              placeholder="Message"
              value={text}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            {!editing && !text.trim() && (
              <button type="button" className={`icon-btn !h-11 !w-11 ${scheduleAt ? '!text-accent' : '!text-ink-400'}`} onClick={() => setScheduling(true)} aria-label="Schedule message" title="Schedule message">
                <IconClock width={20} height={20} />
              </button>
            )}
            {text.trim() || editing ? (
              <button
                className="flex h-11 w-11 shrink-0 animate-pop items-center justify-center rounded-full bg-accent text-white shadow-[0_6px_14px_-6px_var(--accent)] transition hover:brightness-105 active:scale-90 disabled:opacity-40"
                disabled={!text.trim()}
                aria-label="Send"
                // Tapping Send must not take focus from the message box, or the phone closes the keyboard.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
              >
                <IconSend width={19} height={19} className="-ml-0.5 mt-0.5" />
              </button>
            ) : (
              <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-[0_6px_14px_-6px_var(--accent)] transition active:scale-90" onClick={() => setRecording(true)} aria-label="Record voice message" title="Record voice message">
                <IconMic width={20} height={20} />
              </button>
            )}
          </div>
        </form>
        )}
      </footer>
    </div>
  );
}

function StatusIcon({ m }: { m: LocalMessage }) {
  if (m.status === 'failed') return <IconAlert width={13} height={13} className="text-red-500" />;
  if (m.status === 'pending' || m.status === 'sending') return <IconClock width={13} height={13} />;
  if (m.status === 'sent') return <IconCheck width={13} height={13} />;
  return <IconChecks width={14} height={14} className={m.status === 'read' ? 'text-accent opacity-100' : ''} />;
}

function SendMediaSheet({ files, allowViewOnce, initialCaption, onSend, onClose }: { files: File[]; allowViewOnce: boolean; initialCaption: string; onSend: (viewOnce: boolean, caption: string) => void; onClose: () => void }) {
  const [viewOnce, setViewOnce] = useState(false);
  const [caption, setCaption] = useState(initialCaption);
  const urls = useMemo(() => files.map((f) => (f.type.startsWith('image/') || f.type.startsWith('video/') ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  const onlyMedia = files.every((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
  const photos = files.filter((f) => f.type.startsWith('image/')).length;
  const videos = files.filter((f) => f.type.startsWith('video/')).length;
  const what = [photos && `${photos} photo${photos > 1 ? 's' : ''}`, videos && `${videos} video${videos > 1 ? 's' : ''}`, files.length - photos - videos && `${files.length - photos - videos} file${files.length - photos - videos > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  return (
    <Sheet title={`Send ${what}`} onClose={onClose}>
      <div className="no-scrollbar -mx-1 mb-4 flex gap-2 overflow-x-auto px-1">
        {files.map((f, i) => (
          <div key={i} className="relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl bg-ink-100 dark:bg-white/[0.06]">
            {urls[i] && f.type.startsWith('image/') && <img src={urls[i]!} alt="" className={`h-full w-full object-cover transition ${viewOnce ? 'blur-md' : ''}`} />}
            {urls[i] && f.type.startsWith('video/') && <video src={urls[i]!} muted playsInline className={`h-full w-full object-cover transition ${viewOnce ? 'blur-md' : ''}`} />}
            {!urls[i] && <div className="grid h-full place-items-center p-2 text-center text-[11px] muted">{f.name}</div>}
            {viewOnce && urls[i] && (
              <span className="absolute inset-0 grid place-items-center">
                <ViewOnceBadge size={34} />
              </span>
            )}
          </div>
        ))}
      </div>
      <input className="input mb-3" placeholder="Add a caption" value={caption} onChange={(e) => setCaption(e.target.value)} aria-label="Caption" />
      {allowViewOnce && onlyMedia && (
        <Group footer="They can open it one time. It then disappears from their device, yours and the server. No preview is sent. Screenshots can’t be blocked on every device, so only send to people you trust.">
          <Row icon={<ViewOnceBadge size={20} />} title="View once" detail="Opens one time, then it’s gone">
            <Switch checked={viewOnce} onChange={setViewOnce} label="View once" />
          </Row>
        </Group>
      )}
      <button className="btn-primary mt-4 w-full !py-3.5" onClick={() => onSend(viewOnce, caption.trim())}>
        <IconSend width={18} height={18} /> Send{viewOnce ? ' · view once' : ''}
      </button>
    </Sheet>
  );
}

/** Live-location state on an SOS bubble. */
function LiveStatus({ m }: { m: LocalMessage }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const live = !m.liveEnded && Date.now() < m.liveUntil!;
  const updated = m.liveUpdatedAt ? Math.round((Date.now() - m.liveUpdatedAt) / 60_000) : null;
  return (
    <div className={`mt-2 flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium ${live ? 'bg-red-500/15' : 'bg-black/5 dark:bg-white/5'}`}>
      {live ? (
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-70" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
        </span>
      ) : (
        <span className="h-2 w-2 rounded-full bg-current opacity-40" />
      )}
      <span>
        {live
          ? `Live location · until ${new Date(m.liveUntil!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${updated !== null ? ` · updated ${updated < 1 ? 'just now' : `${updated} min ago`}` : ''}`
          : `Live location ended${m.liveUpdatedAt ? ` · last seen ${new Date(m.liveUpdatedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : ''}`}
      </span>
    </div>
  );
}

function SchedulePicker({ onPick, onClose }: { onPick: (t: number) => void; onClose: () => void }) {
  const pad = (n: number) => String(n).padStart(2, '0');
  const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const [value, setValue] = useState(local(new Date(Date.now() + 3600_000)));
  const t = new Date(value).getTime();
  const valid = t > Date.now() + 30_000 && t < Date.now() + 365 * 86_400_000;
  const tomorrow9 = new Date();
  tomorrow9.setDate(tomorrow9.getDate() + 1);
  tomorrow9.setHours(9, 0, 0, 0);
  return (
    <Modal title="Schedule message" onClose={onClose}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" onClick={() => onPick(Date.now() + 3600_000)}>
            In 1 hour
          </button>
          <button className="btn-ghost" onClick={() => onPick(tomorrow9.getTime())}>
            Tomorrow 9:00
          </button>
        </div>
        <input className="input" type="datetime-local" value={value} min={local(new Date())} onChange={(e) => setValue(e.target.value)} aria-label="Delivery time" />
        <p className="text-xs muted">The encrypted message waits on the server and is delivered at this time, even if this device is off. You can cancel it until then.</p>
        <button className="btn-primary w-full" disabled={!valid} onClick={() => onPick(t)}>
          Set time
        </button>
      </div>
    </Modal>
  );
}

function Bubble({ m, isGroup, replied, meId, onReply, onEdit, onWall }: { m: LocalMessage; onWall?: boolean; isGroup: boolean; replied?: LocalMessage; meId: string; onReply: () => void; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [whoReacted, setWhoReacted] = useState(false);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const peerName = useApp((st) => st.conversations.find((c) => c.peer === m.peer)?.name);
  const { dx, handlers } = useMessageGestures({ onOpen: () => setOpen(true), onReply: m.scheduledFor || m.deleted ? undefined : onReply, disabled: m.kind === 'call' || m.kind === 'sos' });
  const mine = m.fromMe;
  const reactions = Object.entries(m.reactions ?? {});
  const remaining = m.expiresAt ? Math.max(0, Math.round((m.expiresAt - Date.now()) / 1000)) : null;

  if (m.kind === 'call') {
    return (
      <div className="flex justify-center">
        <span className={`my-1 rounded-full px-3.5 py-1.5 text-[12px] ${onWall ? 'bg-white/85 backdrop-blur-md dark:bg-ink-900/80' : 'bg-ink-50 dark:bg-white/[0.05]'} ${m.call?.outcome === 'missed' && !mine ? 'text-red-600' : 'muted'}`}>
          {m.call?.video ? '📹' : '📞'} {callLabel(m)} · {new Date(m.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
    );
  }

  if (m.kind === 'game' && m.game) {
    const g = m.game;
    const stale = Date.now() - m.sentAt > 15 * 60_000;
    const r = g.result;
    const status = g.text
      ? g.text
      : r
      ? r.me > r.them ? `You won · ${r.me.toLocaleString()} – ${r.them.toLocaleString()}` : r.me < r.them ? `You lost · ${r.me.toLocaleString()} – ${r.them.toLocaleString()}` : `Tie · ${r.me.toLocaleString()}`
      : g.status === 'declined' ? (mine ? 'Declined' : 'You declined')
      : g.status === 'joined' ? (mine ? 'Accepted' : 'You joined')
      : stale ? 'Expired'
      : mine ? 'Waiting for them…' : null;
    return (
      <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
        <div className={`w-[248px] rounded-[18px] border hairline p-3 ${onWall ? 'bg-white/90 backdrop-blur-md dark:bg-ink-900/85' : 'bg-white dark:bg-white/[0.04]'}`}>
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px] bg-accent/10 text-[color-mix(in_oklab,var(--accent)_75%,black)] dark:text-accent">
              <GameArt id={g.id} size={30} />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[14.5px] font-semibold">{gameName(g.id)}</span>
              <span className="block text-[12.5px] muted">{mine ? 'You sent a challenge' : `${(m.from ? memberName(m.peer, m.from) : peerName) ?? 'They'} challenged ${m.from ? 'the group' : 'you'}`}</span>
            </span>
          </div>
          {status ? (
            <div className="mt-2.5 text-[12.5px] font-medium muted">{status}</div>
          ) : (
            <div className="mt-3 flex gap-2">
              <button className="flex-1 rounded-full bg-accent py-2 text-[13.5px] font-semibold text-ink-950 transition active:scale-95" onClick={() => void games.join(m).catch((e) => notify(errorText(e), 'error'))}>
                Join
              </button>
              <button className="flex-1 rounded-full bg-black/[0.05] py-2 text-[13.5px] font-semibold transition active:scale-95 dark:bg-white/[0.07]" onClick={() => void games.decline(m)}>
                Decline
              </button>
            </div>
          )}
          <div className="mt-1.5 text-right text-[10.5px] muted">{new Date(m.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
        </div>
      </div>
    );
  }

  if (m.kind === 'sos') {
    return (
      <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
        <div className="max-w-[80%] rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-sm text-red-950 dark:bg-red-950/40 dark:text-red-100">
          <div className="mb-1 font-semibold">🆘 Emergency SOS</div>
          <div className="whitespace-pre-wrap">{m.body}</div>
          {m.location && (
            <div className="mt-2 text-xs">
              Location: {m.location.lat.toFixed(5)}, {m.location.lng.toFixed(5)}
              {m.location.accuracy ? ` (±${Math.round(m.location.accuracy)} m)` : ''} ·{' '}
              <a className="underline" href={`https://www.openstreetmap.org/?mlat=${m.location.lat}&mlon=${m.location.lng}#map=16/${m.location.lat}/${m.location.lng}`} target="_blank" rel="noreferrer noopener">
                open map
              </a>
            </div>
          )}
          {m.battery !== undefined && <div className="text-xs">Battery: {Math.round(m.battery * 100)}%</div>}
          {m.liveUntil && <LiveStatus m={m} />}
          <div className="mt-2 flex items-center justify-between gap-3 text-xs">
            <span>{mine ? (m.sosAcknowledged ? '✔ Acknowledged by recipient' : m.status === 'failed' ? 'Failed to send' : m.status === 'delivered' || m.status === 'read' ? 'Delivered — awaiting acknowledgement' : m.status === 'sent' ? 'Sent — not yet delivered' : 'Sending…') : m.sosAcknowledged ? 'You acknowledged this' : ''}</span>
            {!mine && !m.sosAcknowledged && (
              <button className="btn-danger !px-3 !py-1.5 !text-xs" onClick={() => actions.acknowledgeSos(m)}>
                Acknowledge
              </button>
            )}
            {mine && m.status === 'failed' && (
              <button className="underline" onClick={() => actions.retry(m.id)}>
                Retry
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const myReaction = m.reactions?.[meId];
  const actionsList: MessageAction[] = [];
  const ic = { width: 19, height: 19 };
  if (!m.deleted) {
    if (!m.scheduledFor) actionsList.push({ label: 'Reply', icon: <IconReply {...ic} />, onClick: onReply });
    if (m.body) actionsList.push({ label: 'Copy', icon: <IconCopy {...ic} />, onClick: () => void navigator.clipboard.writeText(m.body).then(() => notify('Copied')) });
    if (!m.scheduledFor && !m.viewOnce && (m.attachment || m.kind === 'text' || m.kind === 'contact')) actionsList.push({ label: 'Forward', icon: <IconForward {...ic} />, onClick: () => setForwarding(true) });
    if (!m.scheduledFor) actionsList.push({ label: m.pinned ? 'Unpin' : 'Pin', icon: <IconPin {...ic} />, onClick: () => void actions.pinMessage(m, !m.pinned) });
    if (mine && m.kind === 'text') actionsList.push({ label: 'Edit', icon: <IconEdit {...ic} />, onClick: onEdit });
    if (!mine && m.body) actionsList.push({ label: 'Translate', icon: <IconGlobe {...ic} />, onClick: () => void actions.translate(m).catch((e) => notify(errorText(e), 'error')) });
    if (m.scheduledFor) actionsList.push({ label: 'Cancel scheduled', icon: <IconClock {...ic} />, danger: true, onClick: () => void actions.cancelScheduled(m).catch((e) => notify(errorText(e), 'error')) });
    if (mine && !m.scheduledFor) actionsList.push({ label: 'Delete for everyone', icon: <IconTrash {...ic} />, danger: true, onClick: () => void actions.deleteForEveryone(m) });
  }
  actionsList.push({ label: 'Delete for me', icon: <IconTrash {...ic} />, danger: true, onClick: () => void actions.deleteForMe(m) });

  const repliedName = replied ? (replied.fromMe ? 'You' : isGroup ? memberName(m.peer, replied.from) : (peerName ?? 'Them')) : '';
  const repliedText = replied ? (replied.deleted ? 'Deleted message' : replied.body.slice(0, 140) || preview(replied)) : '';

  return (
    <div id={`msg-${m.id}`} className={`group -mx-2 flex rounded-xl px-2 ${mine ? 'justify-end' : 'justify-start'} ${Object.keys(m.reactions ?? {}).length ? 'mb-3.5' : ''} ${Date.now() - m.sentAt < 4000 ? `animate-bubble ${mine ? 'origin-bottom-right' : 'origin-bottom-left'}` : ''}`}>
      {forwarding && <ConversationPicker title="Forward to" multi action="Forward" filter={(c) => c.peer !== m.peer} onPick={(cs) => actions.forward(m, cs.map((c) => c.peer)).catch((e) => notify(errorText(e), 'error'))} onClose={() => setForwarding(false)} />}
      {open && bubbleRef.current && <MessageFocus anchor={bubbleRef.current} mine={mine} myReaction={myReaction} onReact={(e) => void actions.react(m, e)} actions={actionsList} onClose={() => setOpen(false)} />}
      {whoReacted && <ReactionsSheet m={m} meId={meId} isGroup={isGroup} peerName={peerName} onClose={() => setWhoReacted(false)} />}
      <div className="relative max-w-[80%] md:max-w-[68%]">
        <SwipeReplyHint dx={dx} />
        <div
          ref={bubbleRef}
          {...handlers}
          style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : 'transform 280ms var(--ease-spring)', touchAction: 'pan-y' }}
          className={`relative text-[15px] leading-[1.45] [-webkit-touch-callout:none] [@media(pointer:coarse)]:select-none ${open ? 'opacity-0' : ''} rounded-[16px] px-3.5 py-2 ${mine ? 'rounded-br-[6px]' : 'rounded-bl-[6px]'} ${mine ? (onWall ? 'bg-[color-mix(in_oklab,var(--accent)_24%,white)] text-ink-900 shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[color-mix(in_oklab,var(--accent)_32%,#111)] dark:text-white' : 'bg-[color-mix(in_oklab,var(--accent)_14%,white)] dark:bg-[color-mix(in_oklab,var(--accent)_20%,#0d0d0d)]') : onWall ? 'bg-white/95 shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-ink-900/95' : 'bg-ink-50 dark:bg-white/[0.06]'}`}
        >
          {isGroup && !mine && m.from && <div className="mb-1 text-[12.5px] font-medium text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">{memberName(m.peer, m.from)}</div>}
          {m.scheduledFor && <div className="mb-0.5 text-[11px] font-medium opacity-80">🕒 Scheduled for {new Date(m.scheduledFor).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div>}
          {m.pinned && <div className="mb-0.5 text-[11px] opacity-60">📌 Pinned</div>}
          {m.forwarded && <div className="mb-0.5 text-[11px] italic opacity-60">Forwarded</div>}
          {replied && <ReplyQuote name={repliedName} text={repliedText} mine={mine} onJump={() => jumpToMessage(replied.id)} />}
          {m.deleted ? (
            <span className="italic opacity-60">This message was deleted</span>
          ) : (
            <>
              {m.kind === 'attachment' && <AttachmentView m={m} />}
              {m.kind === 'contact' && m.contact && (
                <div className="flex min-w-48 items-center gap-3">
                  <Avatar name={m.contact.name} size={36} userId={m.contact.userId} />
                  <div className="flex-1">
                    <div className="font-medium">{m.contact.name}</div>
                    {m.contact.phone && <div className="text-xs opacity-70">{m.contact.phone}</div>}
                  </div>
                  {m.contact.userId !== meId && (
                    <button className="rounded-lg border border-current px-2 py-1 text-xs" onClick={() => actions.openContact(m.contact!.userId, m.contact!.name)}>
                      Message
                    </button>
                  )}
                </div>
              )}
              {m.body && <div className={`whitespace-pre-wrap break-words text-left ${m.kind === 'attachment' ? 'mt-1.5' : ''}`}>{linkify(m.body)}</div>}
              {m.translation && <div className="mt-1 border-t border-current/20 pt-1 text-[13px] italic opacity-80">{m.translation} <span className="text-[10px] not-italic">· translated on this device</span></div>}
            </>
          )}
          <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] opacity-60">
            {remaining !== null && <span title="Disappears">⏱ {remaining > 3600 ? `${Math.round(remaining / 3600)}h` : remaining > 60 ? `${Math.round(remaining / 60)}m` : `${remaining}s`}</span>}
            {m.edited && !m.deleted && <span>edited</span>}
            <span>{new Date(m.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            {mine && <StatusIcon m={m} />}
          </div>
          {!m.deleted && <ReactionPill reactions={m.reactions ?? {}} meId={meId} mine={mine} onOpen={() => setWhoReacted(true)} />}
        </div>
        {m.status === 'failed' && (
          <button className="mt-1 text-[12px] font-medium text-[#ef4444]" onClick={() => void (m.pendingAttachment && !m.attachment ? actions.retryUpload(m.id) : actions.retry(m.id)).catch((e) => notify(errorText(e), 'error'))}>
            Not sent{m.error ? ` (${m.error})` : ''} — retry
          </button>
        )}
        <div className={`absolute top-0 hidden h-full items-center gap-0.5 [@media(hover:hover)]:flex ${mine ? 'right-full pr-1.5' : 'left-full pl-1.5'}`}>
          {!m.deleted && (
            <button className="grid h-8 w-8 place-items-center rounded-full text-ink-400 opacity-0 transition hover:bg-black/5 hover:text-ink-700 group-hover:opacity-100 dark:hover:bg-white/10 dark:hover:text-ink-100" onClick={() => setOpen(true)} aria-label="React">
              <IconSmilePlus width={17} height={17} />
            </button>
          )}
          {!m.deleted && !m.scheduledFor && (
            <button className="grid h-8 w-8 place-items-center rounded-full text-ink-400 opacity-0 transition hover:bg-black/5 hover:text-ink-700 group-hover:opacity-100 dark:hover:bg-white/10 dark:hover:text-ink-100" onClick={onReply} aria-label="Reply">
              <IconReply width={17} height={17} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A private nickname for a contact: shown instead of their name everywhere in your app, on all your devices. */
function NicknameSheet({ peer, nickname, realName, onClose }: { peer: string; nickname: string; realName: string; onClose: () => void }) {
  const [value, setValue] = useState(nickname);
  const save = (v: string) =>
    void actions
      .setNickname(peer, v)
      .then(() => (notify(v.trim() ? `Saved. ${realName} will appear as "${v.trim()}" for you.` : 'Nickname removed.'), onClose()))
      .catch((e) => notify(errorText(e), 'error'));
  return (
    <Sheet title={nickname ? 'Change nickname' : 'Add nickname'} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save(value);
        }}
      >
        <input className="input" autoFocus maxLength={64} placeholder={realName} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Nickname" />
        <p className="px-1 text-[13px] muted">Only you see this name, on all your devices. {realName} isn't told and still sees their own name.</p>
        <button className="btn-primary w-full" disabled={value.trim() === nickname}>
          Save
        </button>
        {nickname && (
          <button type="button" className="w-full rounded-full py-2.5 text-[15px] font-semibold text-[#ef4444] transition hover:bg-[#ef4444]/10" onClick={() => save('')}>
            Remove nickname
          </button>
        )}
      </form>
    </Sheet>
  );
}

/** Who reacted with what; tap your own reaction to remove it. */
function ReactionsSheet({ m, meId, isGroup, peerName, onClose }: { m: LocalMessage; meId: string; isGroup: boolean; peerName?: string; onClose: () => void }) {
  const entries = Object.entries(m.reactions ?? {}).sort(([a], [b]) => (a === meId ? -1 : b === meId ? 1 : 0));
  return (
    <Sheet title={`${entries.length} ${entries.length === 1 ? 'reaction' : 'reactions'}`} onClose={onClose}>
      <Group>
        {entries.map(([who, e]) => {
          const name = who === meId ? 'You' : isGroup ? memberName(m.peer, who) : (peerName ?? 'Them');
          return (
            <Row
              key={who}
              icon={<Avatar name={name} size={36} userId={who} />}
              tint="transparent"
              title={<span className="font-medium">{name}</span>}
              detail={who === meId ? 'Tap to remove' : undefined}
              onClick={who === meId ? () => (void actions.react(m, e), onClose()) : undefined}
            >
              <span className="text-[24px]">{e}</span>
            </Row>
          );
        })}
      </Group>
    </Sheet>
  );
}

/**
 * Turns URLs into links. Link previews are deliberately not fetched: doing so
 * from the server would reveal the URL to it, and browsers block fetching
 * arbitrary pages client-side. Links open with noopener/noreferrer.
 */
function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s<]+[^\s<.,;:!?)"'\]])/g);
  return parts.map((p, i) =>
    i % 2 ? (
      <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow" className="underline break-all">
        {p}
      </a>
    ) : (
      p
    ),
  );
}
