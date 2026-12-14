import { useEffect, useState } from 'react';
import { notify, errorText, useApp } from '../lib/engine';
import { games } from '../lib/gameplay';
import { GAMES, gameMeta, gameName, type GameMeta } from '../games/meta';
import { GameArt } from '../games/GameArt';
import { getBest } from '../games/GameScreen';
import { ConversationPicker } from './Pickers';
import { Avatar, Page, Sheet } from './kit';

/** The games hub: play alone, or challenge a friend to a live race on the same level. */
export function Games() {
  const conversations = useApp((s) => s.conversations);
  const presence = useApp((s) => s.presence);
  const [picked, setPicked] = useState<GameMeta | null>(null);
  const [challenging, setChallenging] = useState<{ game: GameMeta; peer?: string } | null>(null);
  const [best, setBest] = useState<Record<string, number>>({});
  useEffect(() => {
    void Promise.all(GAMES.map(async (g) => [g.id, await getBest(g.id)] as const)).then((e) => setBest(Object.fromEntries(e)));
  }, [picked]);

  const playing = conversations.filter((c) => !c.isGroup && !c.hidden && presence[c.peer]?.activity && gameMeta(presence[c.peer]!.activity!));
  const challenge = (peer: string, g: GameMeta) => {
    setChallenging(null);
    setPicked(null);
    void games.challenge(peer, g.id).catch((e) => notify(errorText(e), 'error'));
  };

  return (
    <Page title="Games" sub="Retro-style games. Play alone or race a friend live on the same level.">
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

      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
        {GAMES.map((g, i) => (
          <button
            key={g.id}
            onClick={() => setPicked(g)}
            className="group flex flex-col items-start rounded-[22px] border hairline bg-white p-4 text-left transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_-18px_rgba(0,0,0,0.35)] active:scale-[0.97] dark:bg-white/[0.03]"
            style={{ animation: `rise 420ms var(--ease-spring) ${i * 35}ms both` }}
          >
            <span className="mb-3 grid h-14 w-14 place-items-center rounded-[16px] bg-accent/10 text-[color-mix(in_oklab,var(--accent)_75%,black)] transition-transform duration-300 group-hover:scale-105 dark:text-accent">
              <GameArt id={g.id} size={38} />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">{g.name}</span>
            <span className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug muted">{g.tagline}</span>
            <span className="mt-2 text-[11.5px] tabular-nums muted">{best[g.id] ? `Best ${best[g.id]!.toLocaleString()}` : 'Not played yet'}</span>
          </button>
        ))}
      </div>

      {picked && (
        <Sheet title={picked.name} onClose={() => setPicked(null)}>
          <div className="mb-5 flex flex-col items-center text-center">
            <span className="grid h-24 w-24 place-items-center rounded-[28px] bg-accent/10 text-[color-mix(in_oklab,var(--accent)_75%,black)] dark:text-accent">
              <GameArt id={picked.id} size={64} />
            </span>
            <div className="mt-3 text-[14px] muted">{picked.tagline}</div>
            {!!best[picked.id] && <div className="mt-1 text-[13px] font-semibold tabular-nums">Your best: {best[picked.id]!.toLocaleString()}</div>}
          </div>
          <div className="space-y-2">
            <button className="btn-primary w-full" onClick={() => (setPicked(null), games.playSolo(picked.id))}>
              Play
            </button>
            <button className="w-full rounded-full bg-black/[0.05] py-3 text-[15px] font-semibold transition active:scale-[0.98] dark:bg-white/[0.07]" onClick={() => setChallenging({ game: picked })}>
              Challenge a friend
            </button>
          </div>
          <p className="mt-4 px-2 text-center text-[12.5px] muted">
            {picked.controls === 'none' ? 'Tap a square, then a number.' : picked.controls === 'tap' ? 'Tap to play. On a keyboard: arrows and Space.' : 'Use the on-screen pad, swipes, or the arrow keys with Space (A) and X (B).'}
          </p>
        </Sheet>
      )}

      {challenging && !challenging.peer && (
        <ConversationPicker
          title={`Challenge to ${challenging.game.name}`}
          action="Challenge"
          filter={(c) => !c.isGroup && !c.hidden && !c.left}
          onPick={(cs) => cs[0] && challenge(cs[0].peer, challenging.game)}
          onClose={() => setChallenging(null)}
        />
      )}
      {challenging?.peer && (
        <Sheet title={`Play with ${conversations.find((c) => c.peer === challenging.peer)?.name ?? 'friend'}`} onClose={() => setChallenging(null)}>
          <p className="mb-4 text-[14px] muted">They’re playing {challenging.game.name}. Send a challenge to race them on the same level.</p>
          <div className="space-y-2">
            {[challenging.game, ...GAMES.filter((g) => g.id !== challenging.game.id)].slice(0, 4).map((g) => (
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
