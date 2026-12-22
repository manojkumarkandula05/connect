import { useEffect, useRef, useState } from 'react';
import { shouldOfferNotifications, turnOnNotifications } from '../lib/push';
import { actions, errorText, useApp } from '../lib/engine';
import { getLock } from '../lib/applock';
import type { Conversation, LocalMessage } from '../lib/idb';
import { PinPrompt } from './Lock';
import { NewGroup } from './Groups';
import { IconArchive, IconBellOff, IconBell, IconChat, IconCompose, IconLock, IconMoreV, IconPin, IconSearch, IconTrash, IconUnread, IconUserX, IconUsers, IconX } from './icons';
import { client, memberName, notify, preview } from '../lib/engine';
import { jumpToMessage } from './MessageActions';
import { useOverlay } from '../lib/overlays';
import { Page, Sheet, Avatar as Av } from './kit';
import { FindPerson } from './FindPerson';
import { gameName } from '../games/meta';

const FILTERS = ['All', 'Unread', 'Groups', 'Personal', 'Work', 'Family'] as const;
type Filter = (typeof FILTERS)[number] | 'Archived' | 'Hidden';

type Tab = 'chats' | 'archived' | 'hidden';

export { Avatar } from './kit';

export function timeLabel(ts: number) {
  if (!ts) return '';
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = Math.floor((today.setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 14) return 'Last week';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function ChatList() {
  const { conversations, activePeer, hiddenUnlocked } = useApp();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [askPin, setAskPin] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [newGroup, setNewGroup] = useState(false);
  const [menu, setMenu] = useState(false);
  const [actionsFor, setActionsFor] = useState<Conversation | null>(null);
  const tab: Tab = filter === 'Archived' ? 'archived' : filter === 'Hidden' ? 'hidden' : 'chats';

  const list = conversations.filter((c) => {
    if (tab === 'hidden') return c.hidden;
    if (c.hidden) return false;
    if (tab === 'archived') return c.archived;
    if (c.archived) return false;
    if (filter === 'Unread') return c.unread > 0;
    if (filter === 'Groups') return !!c.isGroup;
    if (filter !== 'All') return c.category === filter;
    return true;
  });
  const q = query.trim().toLowerCase();
  const shown = q ? list.filter((c) => c.name.toLowerCase().includes(q) || c.realName?.toLowerCase().includes(q) || c.phone?.includes(q) || c.lastPreview.toLowerCase().includes(q)) : list;
  const [found, setFound] = useState<LocalMessage[]>([]);
  useEffect(() => {
    if (q.length < 2) return setFound([]);
    let current = true;
    const t = setTimeout(() => void actions.searchMessages(q).then((r) => current && setFound(r)), 200);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [q]);
  const archivedCount = conversations.filter((c) => c.archived && !c.hidden).length;

  async function openHidden() {
    if (hiddenUnlocked) return setFilter('Hidden');
    if (!(await getLock())) {
      notify('Set an app PIN in Settings → App lock to use hidden chats.');
      return;
    }
    setAskPin(true);
  }

  if (askPin) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <PinPrompt
          title="Open hidden chats"
          onUnlock={() => {
            useApp.setState({ hiddenUnlocked: true });
            setAskPin(false);
            setFilter('Hidden');
          }}
          onCancel={() => setAskPin(false)}
        />
      </div>
    );
  }

  const title = filter === 'Archived' ? 'Archives' : filter === 'Hidden' ? 'Hidden' : 'Chats';
  return (
    <div className="relative h-full">
    <Page
      title={title}
      left={
        filter === 'Archived' || filter === 'Hidden' ? (
          <button className="ring-btn" onClick={() => setFilter('All')} aria-label="Back to chats">
            <IconX width={18} height={18} />
          </button>
        ) : (
          <button className={`ring-btn ${searching ? '!border-accent !text-accent' : ''}`} onClick={() => (setSearching((v) => !v), setQuery(''))} aria-label="Search">
            <IconSearch width={18} height={18} />
          </button>
        )
      }
      actions={
        <div className="relative">
          <button className="ring-btn" onClick={() => setMenu((v) => !v)} aria-label="More options" aria-expanded={menu}>
            <IconMoreV width={20} height={20} />
          </button>
          {menu && (
            <>
              <Backdrop onClose={() => setMenu(false)} />
              <div className="absolute right-0 top-12 z-40 w-56 origin-top-right animate-pop rounded-[20px] border border-ink-100 bg-white p-1.5 shadow-[0_18px_50px_-14px_rgba(16,24,16,0.28)] dark:border-white/10 dark:bg-ink-900">
                <MenuRow icon={<IconCompose width={18} height={18} />} label="New chat" onClick={() => (setAdding(true), setMenu(false))} />
                <MenuRow icon={<IconUsers width={18} height={18} />} label="New group" onClick={() => (setNewGroup(true), setMenu(false))} />
                <MenuRow icon={<IconArchive width={18} height={18} />} label="Archives" count={archivedCount} onClick={() => (setFilter('Archived'), setMenu(false))} />
                <MenuRow icon={<IconLock width={18} height={18} />} label="Hidden chats" onClick={() => (void openHidden(), setMenu(false))} />
              </div>
            </>
          )}
        </div>
      }
    >
      {newGroup && <NewGroup onClose={() => setNewGroup(false)} />}
      {adding && <NewChat onDone={() => setAdding(false)} />}
      {actionsFor && <ChatActions c={actionsFor} onClose={() => setActionsFor(null)} />}
      {searching && (
        <label className="relative mb-3 block animate-pop">
          <IconSearch width={17} height={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-400" />
          <input className="input !rounded-full !py-2.5 !pl-11" autoFocus placeholder="Search chats and messages" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search conversations" />
        </label>
      )}
      {tab === 'chats' && <NotificationBanner />}
      {tab === 'chats' && (
        <div className="no-scrollbar -mx-4 mb-1 flex gap-2 overflow-x-auto px-4 pb-2 pt-1" role="tablist" aria-label="Filters">
          {FILTERS.map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`chip ${filter === f ? 'chip-on' : ''}`}>
              {f}
            </button>
          ))}
        </div>
      )}
      <ul>
        {shown.length === 0 &&
          (q ? found.length > 0 ? null : (
            <li className="py-12 text-center text-[15px] muted">No results for “{query}”</li>
          ) : (
            <li>
              <Empty filter={filter} onNew={() => setAdding(true)} />
            </li>
          ))}
        {shown.map((c, i) => (
          <Row key={c.peer} c={c} active={c.peer === activePeer} index={i} onActions={() => setActionsFor(c)} />
        ))}
      </ul>
      {q && found.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-1 px-1 text-[13px] font-medium text-ink-500 dark:text-ink-400">Messages</h2>
          {found.map((m) => (
            <button key={m.id} className="-mx-2 block w-[calc(100%+16px)] rounded-[16px] px-3 py-2.5 text-left transition hover:bg-ink-50 active:scale-[0.99] dark:hover:bg-white/[0.03]" onClick={() => void actions.openChat(m.peer).then(() => setTimeout(() => jumpToMessage(m.id), 80))}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[14.5px] font-medium">{conversations.find((c) => c.peer === m.peer)?.name}</span>
                <span className="shrink-0 text-[12px] text-ink-400">{timeLabel(m.sentAt)}</span>
              </span>
              <span className="mt-0.5 line-clamp-2 block text-[13.5px] text-ink-500 dark:text-ink-400">
                {m.fromMe ? 'You: ' : m.from ? `${memberName(m.peer, m.from)}: ` : ''}
                {snippet(m, q)}
              </span>
            </button>
          ))}
        </section>
      )}
      {tab === 'chats' && !q && shown.length > 0 && <p className="mt-6 text-center text-[12px] text-ink-300 dark:text-ink-600">Press and hold a chat for more options</p>}
    </Page>
    {/* Floating compose button, above the tab bar on phones */}
      {tab === 'chats' && (
        <button
          onClick={() => setAdding(true)}
          aria-label="New chat"
          className="fixed bottom-[calc(max(env(safe-area-inset-bottom),16px)+86px)] right-5 z-20 flex h-14 w-14 animate-pop items-center justify-center rounded-full bg-accent text-ink-950 shadow-[0_12px_28px_-10px_var(--accent)] transition active:scale-90 md:absolute md:bottom-6 md:right-6"
        >
          <IconCompose width={22} height={22} />
        </button>
      )}
    </div>
  );
}

function Backdrop({ onClose }: { onClose: () => void }) {
  useOverlay(onClose);
  return <div className="fixed inset-0 z-30" onClick={onClose} />;
}

/** The part of a message around the words that were searched for. */
function snippet(m: LocalMessage, q: string) {
  const i = m.body.toLowerCase().indexOf(q);
  if (i < 0) return preview(m);
  return `${i > 40 ? '…' : ''}${m.body.slice(Math.max(0, i - 40), i + 120)}`;
}

function MenuRow({ icon, label, onClick, danger, count }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean; count?: number }) {
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[15px] transition hover:bg-ink-50 active:scale-[0.98] dark:hover:bg-white/[0.05] ${danger ? 'text-[#ef4444]' : 'text-ink-800 dark:text-ink-100'}`}>
      <span className={danger ? '' : 'text-ink-600 dark:text-ink-300'}>{icon}</span>
      <span className="flex-1">{label}</span>
      {!!count && <span className="text-[13px] muted">{count}</span>}
    </button>
  );
}

/** Bottom sheet of per-chat actions (long press on phones, right click on desktop). */
function ChatActions({ c, onClose }: { c: Conversation; onClose: () => void }) {
  const run = (p: Promise<unknown> | void) => {
    onClose();
    void Promise.resolve(p).catch((e) => notify(errorText(e), 'error'));
  };
  return (
    <Sheet title={c.name} onClose={onClose}>
      <div className="-mx-2 pb-1">
        {c.unread === 0 && <MenuRow icon={<IconUnread width={20} height={20} />} label="Mark as unread" onClick={() => run(actions.markUnread(c.peer))} />}
        <MenuRow icon={c.muted ? <IconBell width={20} height={20} /> : <IconBellOff width={20} height={20} />} label={c.muted ? 'Unmute' : 'Mute'} onClick={() => run(actions.setMuted(c.peer, !c.muted))} />
        <MenuRow icon={<IconPin width={20} height={20} />} label={c.pinned ? 'Unpin' : 'Pin to top'} onClick={() => run(actions.setFlags(c.peer, { pinned: !c.pinned }))} />
        <MenuRow icon={<IconArchive width={20} height={20} />} label={c.archived ? 'Unarchive' : 'Archive'} onClick={() => run(actions.setFlags(c.peer, { archived: !c.archived }))} />
        {!c.isGroup && (
          <MenuRow
            icon={<IconUserX width={20} height={20} />}
            label="Block user"
            onClick={() =>
              confirm(`Block ${c.name}? They won't be told.`) &&
              run(client.api(`/users/me/blocks/${c.peer}`, { method: 'PUT' }).then(() => notify(`${c.name} is blocked.`)))
            }
          />
        )}
        <MenuRow
          danger
          icon={<IconTrash width={20} height={20} />}
          label="Delete chat"
          onClick={() => confirm(`Delete this chat with ${c.name} from this device? This can't be undone.`) && run(actions.deleteChat(c.peer))}
        />
      </div>
    </Sheet>
  );
}

function Empty({ filter, onNew }: { filter: Filter; onNew: () => void }) {
  if (filter === 'All')
    return (
      <div className="flex animate-rise flex-col items-center px-6 py-16 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-accent/12 text-accent">
          <IconChat width={28} height={28} />
        </div>
        <div className="text-[17px] font-semibold">Start a conversation</div>
        <p className="mt-1 max-w-[16rem] text-[14px] leading-relaxed muted">Message anyone on CONNECT using their email address.</p>
        <button className="btn-primary mt-5 !text-ink-950" onClick={onNew}>
          New chat
        </button>
      </div>
    );
  return <p className="py-12 text-center text-[15px] muted">{filter === 'Archived' ? 'No archived chats' : filter === 'Hidden' ? 'No hidden chats' : `Nothing in ${filter}`}</p>;
}

function Row({ c, active, index, onActions }: { c: Conversation; active: boolean; index: number; onActions: () => void }) {
  const typing = useApp((s) => s.typing[c.peer]);
  const online = useApp((s) => s.presence[c.peer]?.online);
  const activity = useApp((s) => (c.isGroup ? null : s.presence[c.peer]?.activity ?? null));
  const playing = activity ? gameName(activity) : null;
  const unread = c.unread > 0;
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  return (
    <li className="animate-rise" style={{ animationDelay: `${Math.min(index, 10) * 30}ms` }}>
      <button
        onClick={() => !held.current && actions.openChat(c.peer)}
        onContextMenu={(e) => (e.preventDefault(), onActions())}
        onPointerDown={() => {
          held.current = false;
          hold.current = setTimeout(() => ((held.current = true), navigator.vibrate?.(10), onActions()), 480);
        }}
        onPointerUp={() => clearTimeout(hold.current)}
        onPointerLeave={() => clearTimeout(hold.current)}
        className={`-mx-2 flex w-[calc(100%+16px)] items-center gap-3.5 rounded-[18px] px-2 text-left transition duration-200 active:scale-[0.99] ${active ? 'bg-accent/10 dark:bg-accent/15' : 'hover:bg-ink-50 dark:hover:bg-white/[0.03]'}`}
      >
        <Av name={c.name} size={48} online={!c.isGroup && online} userId={c.isGroup ? undefined : c.peer} zoom />
        <div className={`min-w-0 flex-1 border-b py-[14px] ${active ? 'border-transparent' : 'hairline'}`}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[15.5px] font-medium tracking-[-0.01em]">{c.name}</span>
              {c.isGroup && <IconUsers width={14} height={14} className="shrink-0 text-ink-400" />}
              {c.muted && <IconBellOff width={13} height={13} className="shrink-0 text-ink-400" />}
            </span>
            <span className={`shrink-0 text-[12px] ${unread ? 'font-medium text-ink-900 dark:text-ink-100' : 'text-ink-400'}`}>{timeLabel(c.lastMessageAt)}</span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-3">
            <span className={`truncate text-[13.5px] ${typing ? 'font-medium text-accent' : playing ? 'text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent' : 'text-ink-500 dark:text-ink-400'}`}>
              {typing ? 'typing…' : playing && !unread ? `🎮 playing ${playing}…` : c.draft ? (
                <>
                  <span className="text-[#ef4444]">Draft: </span>
                  {c.draft}
                </>
              ) : (
                c.lastPreview || 'No messages yet'
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {c.pinned && <IconPin width={14} height={14} className="text-ink-400" />}
              {unread && <span className="min-w-[24px] animate-pop rounded-full bg-accent px-2 py-[1px] text-center text-[11.5px] font-semibold text-ink-950">{c.unread > 99 ? '99+' : c.unread}</span>}
            </span>
          </div>
        </div>
      </button>
    </li>
  );
}

function NewChat({ onDone }: { onDone: () => void }) {
  return (
    <Sheet title="New chat" onClose={onDone}>
      <FindPerson
        autoFocus
        action="Start chat"
        busyLabel="Looking up…"
        onSubmit={async (q) => {
          await actions.startChat(q);
          onDone();
        }}
      />
    </Sheet>
  );
}

/** One-tap prompt to allow notifications, so messages are noticed while CONNECT is closed. */
function NotificationBanner() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (localStorage.getItem('connect.notifBannerDismissed')) return;
    void shouldOfferNotifications().then(setShow);
  }, []);
  if (!show) return null;
  const dismiss = () => {
    localStorage.setItem('connect.notifBannerDismissed', '1');
    setShow(false);
  };
  return (
    <div className="mb-3 flex animate-pop items-center gap-3 rounded-[20px] border border-accent/30 bg-accent/10 p-3.5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/20 text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">
        <IconBell width={19} height={19} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[14.5px] font-semibold">Turn on notifications</div>
        <div className="text-[12.5px] leading-snug muted">Know when messages arrive, even when CONNECT is closed.</div>
      </div>
      <button
        className="btn-primary shrink-0 !px-4 !py-2 !text-[13.5px]"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await turnOnNotifications();
            notify('Notifications are on');
            setShow(false);
          } catch (e) {
            notify(errorText(e), 'error');
            dismiss();
          } finally {
            setBusy(false);
          }
        }}
      >
        Turn on
      </button>
      <button className="icon-btn !h-8 !w-8 shrink-0" onClick={dismiss} aria-label="Not now">
        <IconX width={15} height={15} />
      </button>
    </div>
  );
}
