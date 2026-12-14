import { useState } from 'react';
import { useApp } from '../lib/engine';
import type { Conversation } from '../lib/idb';
import { Avatar, Sheet } from './kit';

/** Modal list of conversations to pick from (forwarding, sharing contacts, adding group members). */
export function ConversationPicker({
  title,
  multi,
  filter = () => true,
  action = 'Send',
  onPick,
  onClose,
}: {
  title: string;
  multi?: boolean;
  filter?: (c: Conversation) => boolean;
  action?: string;
  onPick: (peers: Conversation[]) => void | Promise<void>;
  onClose: () => void;
}) {
  const conversations = useApp((s) => s.conversations);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const list = conversations.filter((c) => !c.hidden && !c.left && filter(c) && (c.name + ' ' + (c.realName ?? '')).toLowerCase().includes(q.toLowerCase()));
  const choose = async (peers: string[]) => {
    setBusy(true);
    try {
      await onPick(conversations.filter((c) => peers.includes(c.peer)));
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <input className="input mb-3" autoFocus placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="-mx-2 max-h-[50vh] overflow-y-auto">
        {list.length === 0 && <li className="py-6 text-center text-sm muted">Nobody to show yet.</li>}
        {list.map((c) => (
          <li key={c.peer}>
            <button
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-[15px] transition hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              disabled={busy}
              onClick={() => (multi ? setPicked((p) => (p.includes(c.peer) ? p.filter((x) => x !== c.peer) : [...p, c.peer])) : void choose([c.peer]))}
            >
              <Avatar name={c.name} size={40} userId={c.isGroup ? undefined : c.peer} />
              <span className="flex-1 truncate">{c.name}</span>
              {multi && <input type="checkbox" readOnly checked={picked.includes(c.peer)} />}
            </button>
          </li>
        ))}
      </ul>
      {multi && (
        <button className="btn-primary mt-4 w-full !py-3.5" disabled={!picked.length || busy} onClick={() => void choose(picked)}>
          {busy ? 'Working…' : `${action}${picked.length ? ` (${picked.length})` : ''}`}
        </button>
      )}
    </Modal>
  );
}

export function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      {children}
    </Sheet>
  );
}
