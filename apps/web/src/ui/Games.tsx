import { useEffect, useState } from 'react';
import { notify, errorText, useApp } from '../lib/engine';
import { idbKV } from '../lib/idb';
import { games } from '../lib/gameplay';
import { GAMES, gameMeta, gameName, type GameMeta } from '../games/meta';
import { GameArt } from '../games/GameArt';
import { getBest } from '../games/GameScreen';
import { winsKey } from '../games/TableKit';
import { ConversationPicker } from './Pickers';
import { Avatar, Page, Sheet } from './kit';

const SECTIONS: { id: GameMeta['category']; title: string; sub: string }[] = [
  { id: 'table', title: 'Table games', sub: 'Take turns, live with friends' },
  { id: 'party', title: 'Party games', sub: 'Great in group chats' },
  { id: 'arcade', title: 'Arcade', sub: 'Race friends on the same level' },
  { id: 'puzzle', title: 'Puzzles', sub: 'Think it through' },
];

function Orientation({ o }: { o: GameMeta['orientation'] }) {
  return (
    <svg viewBox="0 0 16 16" width={12} height={12} aria-label={o} className="opacity-60">
      {o === 'portrait' ? <rect x="4.5" y="1.5" width="7" height="13" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" /> : <rect x="1.5" y="4.5" width="13" height="7" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" />}
    </svg>
  );
}
const playersLabel = (g: GameMeta) => (g.players[0] === g.players[1] ? `${g.players[0]} players` : `${g.players[0]}–${g.players[1]} players`);

/** The games hub: play alone, race friends on the same level, or sit down to a table game together. */
export function Games() {
  const conversations = useApp((s) => s.conversations);
  const presence = useApp((s) => s.presence);
  const [picked, setPicked] = useState<GameMeta | null>(null);
  const [challenging, setChallenging] = useState<{ game: GameMeta; peer?: string } | null>(null);
  const [best, setBest] = useState<Record<string, number>>({});
  const [wins, setWins] = useState<Record<string, number>>({});
  useEffect(() => {
    void Promise.all(GAMES.map(async (g) => [g.id, await getBest(g.id)] as const)).then((e) => setBest(Object.fromEntries(e)));
    void Promise.all(GAMES.map(async (g) => [g.id, (await idbKV.get<number>(winsKey(g.id))) ?? 0] as const)).then((e) => setWins(Object.fromEntries(e)));
  }, [picked]);

  const playing = conversations.filter((c) => !c.isGroup && !c.hidden && presence[c.peer]?.activity && gameMeta(presence[c.peer]!.activity!));
  const challenge = (peer: string, g: GameMeta) => {
    setChallenging(null);
    setPicked(null);
    void games.challenge(peer, g.id).catch((e) => notify(errorText(e), 'error'));
  };
  const stat = (g: GameMeta) => (g.mode === 'turn' ? (wins[g.id] ? `${wins[g.id]} win${wins[g.id] === 1 ? '' : 's'}` : 'No wins yet') : best[g.id] ? `Best ${best[g.id]!.toLocaleString()}` : 'Not played yet');
  let i = 0;

  return (
    <Page title="Games" sub="Play alone, or with friends in any chat, group chats too.">
      {playing.length > 0 && (
        <section className="mb-5">
          <div className="mb-2 px-1 text-[13px] font-semibold muted">Friends playing now</div>
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {playing.map((c) => {
              const g = gameMeta(presence[c.peer]!.activity!)!;
              return (
                <button key={c.peer} onClick={() => setChallenging({ game: g, peer: c.peer })} className="flex shrink-0 items-center gap-2.5 rounded-full border hairline py-1.5 pl-1.5 pr-4 text-left transition active:scale-95">
                  <Avatar name={c.name} size={34} userId={c.peer} online />
                  <span>
                    <span className="block max-w-28 truncate text-[13.5px] font-semibold">{c.name}</span>
                    <span className="block text-[12px] text-[color-mix(in_oklab,var(--accent)_70%,black)] dark:text-accent">playing {g.name}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {SECTIONS.map((sec) => {
        const list = GAMES.filter((g) => g.category === sec.id);
        if (!list.length) return null;
        return (
          <section key={sec.id} className="mb-6">
            <div className="mb-2.5 flex items-baseline justify-between px-1">
              <h2 className="text-[16px] font-semibold tracking-tight">{sec.title}</h2>
              <span className="text-[12px] muted">{sec.sub}</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {list.map((g) => (
                <button
                  key={g.id}
                  onClick={() => setPicked(g)}
                  className="group flex flex-col items-start rounded-[22px] border hairline bg-white p-4 text-left transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_-18px_rgba(0,0,0,0.35)] active:scale-[0.97] dark:bg-white/[0.03]"
                  style={{ animation: `rise 420ms var(--ease-spring) ${i++ * 30}ms both` }}
                >
                  <span className="mb-3 grid h-14 w-14 place-items-center rounded-[16px] bg-accent/10 text-[color-mix(in_oklab,var(--accent)_75%,black)] transition-transform duration-300 group-hover:rotate-[-4deg] group-hover:scale-110 dark:text-accent">
                    <GameArt id={g.id} size={38} />
                  </span>
                  <span className="text-[15px] font-semibold tracking-tight">{g.name}</span>
                  <span className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug muted">{g.tagline}</span>
                  <span className="mt-2 flex w-full items-center gap-1.5 text-[11.5px] tabular-nums muted">
                    <Orientation o={g.orientation} />
                    <span className="truncate">{stat(g)}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}

      {picked && (
        <Sheet title={picked.name} onClose={() => setPicked(null)}>
          <div className="mb-5 flex flex-col items-center text-center">
            <span className="grid h-24 w-24 animate-pop place-items-center rounded-[28px] bg-accent/10 text-[color-mix(in_oklab,var(--accent)_75%,black)] dark:text-accent">
              <GameArt id={picked.id} size={64} />
            </span>
            <div className="mt-3 text-[14px] muted">{picked.tagline}</div>
            <div className="mt-2 flex flex-wrap justify-center gap-1.5 text-[12px] font-medium">
              <span className="flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-1 capitalize dark:bg-white/[0.07]">
                <Orientation o={picked.orientation} /> {picked.orientation}
              </span>
              <span className="rounded-full bg-black/[0.05] px-2.5 py-1 dark:bg-white/[0.07]">{playersLabel(picked)}</span>
              <span className="rounded-full bg-black/[0.05] px-2.5 py-1 dark:bg-white/[0.07]">{picked.mode === 'turn' ? 'Live turns' : 'Live race'}</span>
            </div>
            <div className="mt-2 text-[13px] font-semibold tabular-nums">{stat(picked)}</div>
          </div>
          <div className="space-y-2">
            <button className="btn-primary w-full" onClick={() => (setPicked(null), games.playSolo(picked.id))}>
              {picked.mode === 'turn' && picked.solo > 1 ? 'Play against the computer' : picked.solo === 1 && picked.mode === 'turn' ? 'Practice alone' : 'Play'}
            </button>
            {picked.mode === 'race' && picked.typical && (
              <button className="w-full rounded-full bg-black/[0.05] py-3 text-[15px] font-semibold transition active:scale-[0.98] dark:bg-white/[0.07]" onClick={() => (setPicked(null), games.raceBots(picked.id, 3))}>
                Race computer players
              </button>
            )}
            <button className="w-full rounded-full bg-black/[0.05] py-3 text-[15px] font-semibold transition active:scale-[0.98] dark:bg-white/[0.07]" onClick={() => setChallenging({ game: picked })}>
              Play with friends
            </button>
          </div>
          <p className="mt-4 px-2 text-center text-[12.5px] leading-relaxed muted">{picked.how}</p>
        </Sheet>
      )}

      {challenging && !challenging.peer && (
        <ConversationPicker
          title={`${challenging.game.name}: pick a chat`}
          action="Challenge"
          filter={(c) => !c.hidden && !c.left && (challenging.game.players[1] > 2 || !c.isGroup)}
          onPick={(cs) => cs[0] && challenge(cs[0].peer, challenging.game)}
          onClose={() => setChallenging(null)}
        />
      )}
      {challenging?.peer && (
        <Sheet title={`Play with ${conversations.find((c) => c.peer === challenging.peer)?.name ?? 'friend'}`} onClose={() => setChallenging(null)}>
          <p className="mb-4 text-[14px] muted">They’re playing {challenging.game.name}. Send a challenge to play together.</p>
          <div className="space-y-2">
            {[challenging.game, ...GAMES.filter((g) => g.id !== challenging.game.id)].slice(0, 5).map((g) => (
              <button key={g.id} onClick={() => challenge(challenging.peer!, g)} className="flex w-full items-center gap-3 rounded-[18px] border hairline p-3 text-left transition active:scale-[0.98]">
                <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-accent/10 text-[color-mix(in_oklab,var(--accent)_75%,black)] dark:text-accent">
                  <GameArt id={g.id} size={28} />
                </span>
                <span className="flex-1 text-[15px] font-semibold">Challenge to {gameName(g.id)}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </Page>
  );
}
