import { useState } from 'react';
import { MAX_GROUP_MEMBERS } from '@connect/protocol';
import { actions, client, errorText, memberName, notify, useApp } from '../lib/engine';
import { ConversationPicker, Modal } from './Pickers';
import { Avatar, Group, Page, Row } from './kit';
import { IconPlus, IconSearch, IconUsers } from './icons';
import { FindPerson } from './FindPerson';

/** Creates a group from existing 1:1 contacts. */
export function NewGroup({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (picking) {
    return (
      <ConversationPicker
        title="Add members"
        multi
        action="Add"
        filter={(c) => !c.isGroup && !members.some((m) => m.id === c.peer)}
        onPick={(cs) => setMembers((m) => [...m, ...cs.map((c) => ({ id: c.peer, name: c.name }))])}
        onClose={() => setPicking(false)}
      />
    );
  }
  return (
    <Modal title="New group" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await actions.createGroup(name.trim(), members.map((m) => m.id));
            onClose();
          } catch (err) {
            setError(errorText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <input className="input" placeholder="Group name" maxLength={64} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <div className="space-y-1">
          <div className="label">Members ({members.length + 1} of {MAX_GROUP_MEMBERS})</div>
          {members.map((m) => (
            <div key={m.id} className="flex items-center justify-between text-sm">
              {m.name}
              <button type="button" className="text-xs underline muted" onClick={() => setMembers((x) => x.filter((y) => y.id !== m.id))}>
                remove
              </button>
            </div>
          ))}
          <button type="button" className="btn-ghost w-full" onClick={() => setPicking(true)}>
            Add people
          </button>
        </div>
        <p className="text-xs muted">Group messages are end-to-end encrypted for every member's devices.</p>
        {error && <p className="text-xs text-red-600">{error}</p>}
        <button className="btn-primary w-full" disabled={!name.trim() || busy}>
          {busy ? 'Creating…' : 'Create group'}
        </button>
      </form>
    </Modal>
  );
}

export function GroupInfo({ peer, onClose }: { peer: string; onClose: () => void }) {
  const conv = useApp((s) => s.conversations.find((c) => c.peer === peer));
  const me = useApp((s) => s.me?.id);
  const [name, setName] = useState(conv?.name ?? '');
  const [adding, setAdding] = useState(false);
  if (!conv) return null;
  const amAdmin = conv.members?.find((m) => m.userId === me)?.role === 'admin';
  const run = (p: Promise<unknown>) => p.catch((e) => notify(errorText(e), 'error'));
  if (adding) {
    return (
      <ConversationPicker
        title="Add members"
        multi
        action="Add"
        filter={(c) => !c.isGroup && !conv.members?.some((m) => m.userId === c.peer)}
        onPick={async (cs) => void (await run(actions.addGroupMembers(peer, cs.map((c) => c.peer))))}
        onClose={() => setAdding(false)}
      />
    );
  }
  return (
    <Modal title="Group info" onClose={onClose}>
      {conv.left ? (
        <p className="text-sm muted">You are no longer a member of this group.</p>
      ) : (
        <div className="space-y-4">
          {amAdmin ? (
            <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), void run(actions.renameGroup(peer, name.trim())))}>
              <input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} aria-label="Group name" />
              <button className="btn-ghost" disabled={!name.trim() || name === conv.name}>
                Rename
              </button>
            </form>
          ) : (
            <div className="text-lg font-semibold">{conv.name}</div>
          )}
          <div>
            <div className="label mb-1">{conv.members?.length ?? 0} members</div>
            <ul className="space-y-1">
              {conv.members?.map((m) => (
                <li key={m.userId} className="flex items-center gap-2 text-sm">
                  <Avatar name={memberName(peer, m.userId) || '?'} size={28} userId={m.userId} zoom />
                  <span className="flex-1 truncate">
                    {m.userId === me ? 'You' : memberName(peer, m.userId)}
                    {m.role === 'admin' && <span className="ml-1 text-xs muted">admin</span>}
                  </span>
                  {amAdmin && m.userId !== me && (
                    <>
                      {m.role !== 'admin' && (
                        <button className="text-xs underline muted" onClick={() => run(actions.makeGroupAdmin(peer, m.userId))}>
                          make admin
                        </button>
                      )}
                      <button className="text-xs text-red-600 underline" onClick={() => confirm(`Remove ${m.displayName ?? 'this member'}?`) && run(actions.removeGroupMember(peer, m.userId))}>
                        remove
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {amAdmin && (
            <button className="btn-ghost w-full" onClick={() => setAdding(true)}>
              Add members
            </button>
          )}
          <p className="text-xs muted">The server knows who is in this group and its name (it must, to deliver messages), but cannot read messages, files or calls.</p>
          <button className="btn-danger w-full" onClick={() => confirm('Leave this group?') && run(actions.removeGroupMember(peer, me!).then(onClose))}>
            Leave group
          </button>
        </div>
      )}
    </Modal>
  );
}

/** People you have 1:1 chats with, plus lookup by phone. */
export function Contacts({ onOpen }: { onOpen: () => void }) {
  const conversations = useApp((s) => s.conversations);
  const [q, setQ] = useState('');
  const [newGroup, setNewGroup] = useState(false);
  const people = conversations.filter((c) => !c.isGroup && !c.hidden && (c.name + ' ' + (c.realName ?? '')).toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const groups = conversations.filter((c) => c.isGroup && !c.left && !c.hidden && c.name.toLowerCase().includes(q.toLowerCase()));
  const open = async (peer: string) => {
    await actions.openChat(peer);
    onOpen();
  };
  return (
    <Page
      title="People"
      actions={
        <button className="icon-btn text-accent dark:text-accent" onClick={() => setNewGroup(true)} aria-label="New group" title="New group">
          <IconUsers width={21} height={21} />
        </button>
      }
    >
      <label className="relative mb-5 block">
        <IconSearch width={17} height={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400" />
        <input className="input !rounded-[14px] !py-2.5 !pl-10" placeholder="Search people and groups" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
      </label>
      <FindByPhone onFound={open} />
      <Group title={`People · ${people.length}`} footer={people.length === 0 ? 'People you chat with appear here. CONNECT never uploads your address book.' : undefined}>
        {people.map((c) => (
          <Row key={c.peer} icon={<Avatar name={c.name} size={40} userId={c.peer} zoom />} tint="transparent" title={<span className="font-medium">{c.name}</span>} detail={c.phone} onClick={() => open(c.peer)}>
            {c.emergencyContact && <span className="rounded-full bg-[#ef4444]/10 px-2 py-0.5 text-[11px] font-semibold text-[#ef4444]">SOS</span>}
          </Row>
        ))}
        {people.length === 0 && <div className="px-4 py-3 text-[14px] muted">No people yet</div>}
      </Group>
      <Group title={`Groups · ${groups.length}`}>
        {groups.map((c) => (
          <Row key={c.peer} icon={<Avatar name={c.name} size={40} />} tint="transparent" title={<span className="font-medium">{c.name}</span>} detail={`${c.members?.length ?? 0} members`} onClick={() => open(c.peer)} />
        ))}
        <Row icon={<IconPlus width={18} height={18} />} title={<span className="font-medium text-accent">New group</span>} onClick={() => setNewGroup(true)} />
      </Group>
      {newGroup && <NewGroup onClose={() => setNewGroup(false)} />}
    </Page>
  );
}

function FindByPhone({ onFound }: { onFound: (peer: string) => void }) {
  return (
    <div className="card mb-7 p-4">
      <div className="mb-3 text-[15px] font-semibold">Find someone</div>
      <FindPerson
        action="Find"
        busyLabel="Looking up…"
        onSubmit={async (q) => {
          const u = 'email' in q ? await client.findByEmail(q.email) : await client.findByPhone(q.phone);
          await actions.openContact(u.id, u.displayName ?? u.email ?? u.phone ?? 'CONNECT user');
          onFound(u.id);
        }}
      />
    </div>
  );
}
