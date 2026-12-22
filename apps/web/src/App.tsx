import { useEffect, useRef, useState } from 'react';
import { actions, errorText, notify, useApp } from './lib/engine';
import { closeTopOverlay } from './lib/overlays';
import { useCall } from './lib/calls';
import { ErrorBoundary, Problem } from './ui/ErrorBoundary';
import { getLock } from './lib/applock';
import { ensurePush } from './lib/push';
import { ProfileSetup, SignIn } from './ui/Auth';
import { LockScreen } from './ui/Lock';
import { ChatList } from './ui/ChatList';
import { ChatView } from './ui/ChatView';
import { Sos } from './ui/Sos';
import { Settings } from './ui/Settings';
import { Contacts } from './ui/Groups';
import { CallOverlay } from './ui/Call';
import { IconChat, IconGamepad, IconSettings, IconShield, IconSos, IconUsers } from './ui/icons';
import { Games } from './ui/Games';
import { GameScreen } from './games/GameScreen';
import { games, useGames } from './lib/gameplay';
import { Avatar } from './ui/kit';
import { IslandNav } from './ui/IslandNav';

type View = 'chats' | 'contacts' | 'games' | 'sos' | 'settings';

function useAutoLock() {
  const lastActive = useRef(Date.now());
  useEffect(() => {
    const touch = () => (lastActive.current = Date.now());
    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const check = async () => {
      const lock = await getLock();
      if (!lock || useApp.getState().locked) return;
      if (Date.now() - lastActive.current >= lock.timeoutSec * 1000) useApp.setState({ locked: true, hiddenUnlocked: false, activePeer: null });
    };
    const t = setInterval(check, 5000);
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        lastActive.current = Math.min(lastActive.current, Date.now());
        void getLock().then((l) => l && l.timeoutSec === 0 && useApp.setState({ locked: true, hiddenUnlocked: false, activePeer: null }));
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      clearInterval(t);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
}

/**
 * Makes the phone's back gesture (and the browser's back button) move through the app's own screens:
 * an open chat goes back to the chat list, other tabs go back to Chats. On the Chats list the first back
 * shows a hint; a second one within 2 seconds leaves the app (the Android app closes, an installed
 * web app closes, a browser tab goes to the previous page).
 */
function useBackNavigation(active: boolean, view: View, setView: (v: View) => void, activePeer: string | null) {
  const state = useRef({ view, activePeer, exitArmed: false });
  state.current.view = view;
  state.current.activePeer = activePeer;
  const guard = () => {
    // A "guard" history entry above the app's own entry catches the back gesture instead of leaving.
    if (!(history.state && history.state.connectGuard)) history.pushState({ connectGuard: true }, '');
  };
  useEffect(() => {
    if (!active) return;
    guard();
    let rearm: ReturnType<typeof setTimeout> | undefined;
    const onPop = () => {
      const s = state.current;
      // The topmost thing goes first; a call is only ended with its own button.
      if (useCall.getState().call) void 0;
      else if (closeTopOverlay()) void 0;
      else if (useGames.getState().open) games.close();
      else if (s.activePeer) actions.openChat(null);
      else if (s.view !== 'chats') setView('chats');
      else {
        // At the root: leave history without the guard for 2 seconds, so the next back exits.
        s.exitArmed = true;
        notify('Swipe back again to exit');
        rearm = setTimeout(() => {
          s.exitArmed = false;
          guard();
        }, 2000);
        return;
      }
      guard();
    };
    window.addEventListener('popstate', onPop);
    // Android app: the hardware back button / gesture goes through the same history; with nothing left, close the app.
    type CapApp = { addListener(e: 'backButton', cb: (ev: { canGoBack: boolean }) => void): Promise<{ remove(): void }>; exitApp(): void };
    const capApp = (window as unknown as { Capacitor?: { Plugins?: { App?: CapApp } } }).Capacitor?.Plugins?.App;
    const backSub = capApp?.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : capApp.exitApp()));
    return () => {
      void backSub?.then((h) => h.remove());
      clearTimeout(rearm);
      window.removeEventListener('popstate', onPop);
    };
  }, [active, setView]);
  // Moving to another screen while the exit hint is showing puts the guard back.
  useEffect(() => {
    if (active && state.current.exitArmed && (view !== 'chats' || activePeer)) {
      state.current.exitArmed = false;
      guard();
    }
  }, [active, view, activePeer]);
}

export function App() {
  const { ready, signedIn, needsProfile, locked, activePeer, connection, notice, me } = useApp();
  const [view, setView] = useState<View>('chats');
  useAutoLock();
  useBackNavigation(ready && signedIn && !locked && !needsProfile, view, setView, activePeer);

  const [startError, setStartError] = useState('');
  const start = () => {
    setStartError('');
    actions.init().catch((e) => (console.error(e), setStartError(errorText(e))));
  };
  useEffect(start, []);
  // Short interruptions (switching apps, a lift) fix themselves; only a lasting one is worth a message.
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (connection === 'online') return setOffline(false);
    const t = setTimeout(() => setOffline(true), 2500);
    return () => clearTimeout(t);
  }, [connection === 'online']);

  useEffect(() => {
    if (signedIn && !locked) void ensurePush();
  }, [signedIn, locked]);

  if (!ready && startError) return <Problem title="CONNECT couldn’t open your chats" detail={startError} onRetry={start} />;
  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center">
        <img src="/icon.svg" alt="CONNECT" className="h-16 w-16 animate-pulse rounded-[22px]" />
      </div>
    );
  }
  if (!signedIn) return <SignIn />;
  if (locked) return <LockScreen onUnlock={() => useApp.setState({ locked: false })} />;
  if (needsProfile) return <ProfileSetup />;

  const nav: [View, string, typeof IconChat][] = [
    ['chats', 'Chats', IconChat],
    ['contacts', 'People', IconUsers],
    ['games', 'Games', IconGamepad],
    ['sos', 'SOS', IconSos],
    ['settings', 'Settings', IconSettings],
  ];
  const go = (v: View) => {
    setView(v);
    if (v !== 'chats') actions.openChat(null);
  };
  const inChat = view === 'chats' && !!activePeer;

  const navItem = (id: View, label: string, Icon: typeof IconChat, compact: boolean) => {
    const on = view === id;
    const sos = id === 'sos';
    return (
      <button
        key={id}
        onClick={() => go(id)}
        aria-label={label}
        aria-current={on ? 'page' : undefined}
        className={`relative flex shrink-0 flex-col items-center justify-center gap-[3px] rounded-full font-medium transition-all duration-300 ease-[var(--ease-spring)] active:scale-90 ${compact ? 'h-[58px] w-[58px] text-[10.5px]' : 'h-[60px] w-[60px] text-[10.5px]'} ${
          on ? (sos ? 'bg-[#ef4444] text-white shadow-[0_8px_18px_-8px_#ef4444]' : 'bg-accent text-ink-950 shadow-[0_8px_18px_-8px_var(--accent)]') : sos ? 'text-[#ef4444] hover:bg-red-50 dark:hover:bg-red-500/10' : 'text-ink-600 hover:bg-ink-50 dark:text-ink-300 dark:hover:bg-white/[0.06]'
        }`}
      >
        <Icon width={20} height={20} strokeWidth={on ? 2 : 1.7} />
        {label}
      </button>
    );
  };

  return (
    <div className="flex h-full md:gap-3 md:p-3">
      {/* Desktop: slim nav column in the same pill style */}
      <nav className="panel hidden w-[84px] shrink-0 flex-col items-center gap-2 rounded-[28px] py-4 md:flex" aria-label="Main">
        <img src="/icon.svg" alt="" className="mb-4 h-10 w-10 rounded-[12px]" />
        {nav.map(([id, label, Icon]) => navItem(id, label, Icon, false))}
        <div className="flex-1" />
        <ConnectionDot connection={connection} />
        <button className="mt-2 rounded-full transition active:scale-95" onClick={() => go('settings')} aria-label="Your profile">
          <Avatar name={me?.displayName || '?'} size={42} userId={me?.id} />
        </button>
      </nav>

      <main className="relative min-h-0 min-w-0 flex-1">
        <ErrorBoundary resetKey={`${view}:${activePeer}`}>
        {view === 'chats' ? (
          <div className="flex h-full md:gap-3">
            <aside className={`h-full w-full overflow-hidden md:panel md:w-[390px] md:shrink-0 md:rounded-[28px] ${activePeer ? 'hidden md:block' : ''}`}>
              <ChatList />
            </aside>
            <section className={`h-full min-w-0 flex-1 overflow-hidden md:panel md:rounded-[28px] ${activePeer ? 'animate-push md:animate-none' : 'hidden md:flex'} md:flex md:flex-col`}>
              {activePeer ? (
                <ChatView key={activePeer} peer={activePeer} />
              ) : (
                <div className="m-auto flex max-w-xs animate-rise flex-col items-center text-center">
                  <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-accent/12 text-accent">
                    <IconShield width={32} height={32} />
                  </div>
                  <div className="text-[20px] font-semibold tracking-[-0.02em]">Private by design</div>
                  <p className="mt-1.5 text-[14px] leading-relaxed muted">Pick a conversation. Messages, calls and files are end-to-end encrypted on your devices — not even our servers can read them.</p>
                </div>
              )}
            </section>
          </div>
        ) : (
          <div key={view} className="h-full animate-fade overflow-hidden md:panel md:rounded-[28px]">
            {view === 'contacts' ? <Contacts onOpen={() => setView('chats')} /> : view === 'games' ? <Games /> : view === 'sos' ? <Sos /> : <Settings />}
          </div>
        )}

        </ErrorBoundary>

        {offline && (
          <div className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+66px)] z-30 flex justify-center">
            <div className="flex animate-pop items-center gap-2 rounded-full border border-ink-100 bg-white px-3.5 py-1.5 text-[12px] font-medium shadow-[0_6px_20px_-8px_rgba(0,0,0,0.2)] dark:border-white/10 dark:bg-ink-900">
              <span className={`h-1.5 w-1.5 rounded-full ${connection === 'connecting' ? 'animate-pulse bg-amber-400' : 'bg-ink-400'}`} />
              {connection === 'connecting' ? 'Connecting…' : 'Offline · messages will send later'}
            </div>
          </div>
        )}
      </main>

      {/* Phone: floating island; the active tab rises into a circle that springs between tabs */}
      {!inChat && (
        <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-[max(env(safe-area-inset-bottom),14px)] md:hidden" aria-label="Main">
          <div className="pointer-events-auto animate-rise">
            <IslandNav items={nav.map(([id, label, Icon]) => ({ id, label, Icon, danger: id === 'sos' }))} active={view} onSelect={go} />
          </div>
        </nav>
      )}

      <GameScreen />
      <CallOverlay />
      {notice && (
        <div className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),14px)] z-[60] flex justify-center px-4">
          <div role="status" className={`max-w-md animate-pop rounded-2xl px-4 py-3 text-[14px] font-medium shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)] ${notice.kind === 'error' ? 'bg-[#ef4444] text-white' : 'bg-ink-950 text-white dark:bg-white dark:text-ink-950'}`}>
            {notice.text}
          </div>
        </div>
      )}
    </div>
  );
}

function ConnectionDot({ connection }: { connection: string }) {
  return (
    <span title={connection === 'online' ? 'Connected' : connection === 'connecting' ? 'Connecting' : 'Offline'} className="flex h-6 items-center">
      <span className={`h-2 w-2 rounded-full ${connection === 'online' ? 'bg-accent shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_20%,transparent)]' : connection === 'connecting' ? 'animate-pulse bg-amber-400' : 'bg-ink-400'}`} />
    </span>
  );
}
