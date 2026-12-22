import { useEffect, useRef, useState } from 'react';
import { disablePush, enablePush, pushState, testPush, turnOnNotifications } from '../lib/push';
import type { DeviceInfo } from '@connect/protocol';
import { actions, client, errorText, notify, syncAppLock, syncHistoryWithOwnDevices, useApp } from '../lib/engine';
import { biometricAvailable, disableBiometric, enableBiometric, getLock, removePin, setLockTimeout, setPin } from '../lib/applock';
import { db } from '../lib/idb';
import { formatBytes } from '../lib/media';
import { ACCENTS } from '../lib/engine';
import { Avatar, Group, Page, Row, Segmented, Sheet, Switch } from './kit';
import { IconBell, IconChat, IconCheck, IconChevron, IconClock, IconDatabase, IconDevices, IconDownload, IconEye, IconFingerprint, IconGlobe, IconImage, IconKeyboard, IconKey, IconLeaf, IconLock, IconLogout, IconMail, IconOnline, IconSparkle, IconTrash, IconUser, IconGamepad } from './icons';
import { WallpaperSheet } from './Wallpaper';
import { ProfilePhoto } from './ProfilePhoto';
import { PhoneField, phoneE164, splitPhone, useCountry } from './phone';
import { PasswordField } from './Auth';
import { presetById } from '../lib/wallpapers';

function Section({ title, children, footer }: { title?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <Group title={title} footer={footer}>
      {children}
    </Group>
  );
}

type Option<T> = [T, string] | [T, string, string];

/** A settings row whose value opens a sheet of options with descriptions and a check. */
function Select<T extends string>({ label, value, options, onChange, icon, description }: { label: string; value: T; options: Option<T>[]; onChange: (v: T) => void | Promise<void>; icon?: React.ReactNode; tint?: string; description?: string }) {
  const [open, setOpen] = useState(false);
  const current = options.find(([v]) => v === value);
  return (
    <>
      <Row icon={icon} title={label} value={current?.[1]} chevron onClick={() => setOpen(true)} />
      {open && (
        <Sheet title={label} onClose={() => setOpen(false)}>
          {description && <p className="-mt-1 mb-4 text-[14px] leading-relaxed muted">{description}</p>}
          <div className="card divide-y divide-ink-100 overflow-hidden dark:divide-white/[0.06]" role="radiogroup" aria-label={label}>
            {options.map(([v, l, hint], i) => {
              const on = v === value;
              return (
                <button
                  key={v}
                  role="radio"
                  aria-checked={on}
                  style={{ animationDelay: `${i * 25}ms` }}
                  className={`flex w-full animate-rise items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-ink-50 active:scale-[0.99] dark:hover:bg-white/[0.03] ${on ? 'bg-accent/[0.06]' : ''}`}
                  onClick={async () => {
                    setOpen(false);
                    if (!on) await onChange(v);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[15.5px] ${on ? 'font-medium' : ''}`}>{l}</span>
                    {hint && <span className="mt-0.5 block text-[13px] leading-snug muted">{hint}</span>}
                  </span>
                  <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 transition duration-300 ${on ? 'scale-100 border-accent bg-accent text-white' : 'border-ink-200 dark:border-ink-600'}`}>
                    {on && <IconCheck width={12} height={12} strokeWidth={3.2} className="animate-pop" />}
                  </span>
                </button>
              );
            })}
          </div>
        </Sheet>
      )}
    </>
  );
}

function Toggle({ label, checked, onChange, hint, icon, tint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; icon?: React.ReactNode; tint?: string }) {
  return (
    <Row icon={icon} tint={tint} title={label} detail={hint}>
      <Switch checked={checked} onChange={onChange} label={label} />
    </Row>
  );
}

const VIS: Option<'everyone' | 'contacts' | 'nobody'>[] = [
  ['everyone', 'Everyone', 'Anyone who has your number'],
  ['contacts', 'My contacts', 'Currently treated like Everyone by the server'],
  ['nobody', 'Nobody', 'Hidden from everyone. You also won’t see theirs.'],
];

/** People this account has blocked, with a way to undo it. */
function BlockedPeople({ onClose }: { onClose: () => void }) {
  const conversations = useApp((s) => s.conversations);
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void (async () => {
      try {
        const ids = await client.api<string[]>('/users/me/blocks');
        const nameOf = async (id: string) =>
          conversations.find((c) => c.peer === id)?.name ?? (await client.api<{ displayName: string | null }>(`/users/${id}`).then((u) => u.displayName, () => null)) ?? 'CONNECT user';
        setList(await Promise.all(ids.map(async (id) => ({ id, name: await nameOf(id) }))));
      } catch (e) {
        setError(errorText(e));
      }
    })();
  }, []);
  return (
    <Sheet title="Blocked people" onClose={onClose}>
      {error ? <p className="py-6 text-center text-[14px] text-[#ef4444]">{error}</p> : !list ? <p className="py-6 text-center text-[14px] muted">Loading…</p> : list.length === 0 ? <p className="py-6 text-center text-[14px] muted">You haven’t blocked anyone.</p> : null}
      {!!list?.length && (
        <Group footer="They aren’t told when you block or unblock them. Messages they sent while blocked are not delivered.">
          {list.map((p) => (
            <Row key={p.id} icon={<Avatar name={p.name} size={36} userId={p.id} />} tint="transparent" title={p.name}>
              <button
                className="rounded-full px-3 py-1 text-[13px] font-semibold text-accent transition hover:bg-accent/10"
                onClick={() =>
                  void client.api(`/users/me/blocks/${p.id}`, { method: 'DELETE' }).then(
                    () => (setList((l) => l!.filter((x) => x.id !== p.id)), notify(`${p.name} is unblocked.`)),
                    (e) => notify(errorText(e), 'error'),
                  )
                }
              >
                Unblock
              </button>
            </Row>
          ))}
        </Group>
      )}
    </Sheet>
  );
}

export function Settings() {
  const [blocked, setBlocked] = useState(false);
  const { me, prefs } = useApp();
  const privacy = (me?.privacy ?? {}) as Record<string, string | boolean>;
  const [name, setName] = useState(me?.displayName ?? '');
  const [about, setAbout] = useState(me?.about ?? '');
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [country, setCountry] = useCountry();
  const [phone, setPhone] = useState('');
  const [wallpaper, setWallpaper] = useState(false);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const historySyncing = useApp((st) => st.historySyncing);
  const [lock, setLock] = useState<{ timeoutSec: number; biometricId?: string } | undefined>();
  const [pin, setPinInput] = useState('');
  const [storage, setStorage] = useState<{ messages: number; usage?: number; media?: { bytes: number; count: number } }>({ messages: 0 });

  const loadDevices = () => client.devices().then(setDevices).catch((e) => notify(errorText(e), 'error'));
  useEffect(() => {
    void loadDevices();
    void getLock().then(setLock);
    void (async () => {
      const count = await (await db()).count('messages');
      const est = await navigator.storage?.estimate?.();
      setStorage({ messages: count, usage: est?.usage, media: await actions.mediaUsage() });
    })();
    const off = client.on('device', () => void loadDevices());
    return off;
  }, []);

  const savePrivacy = (patch: Record<string, unknown>) => actions.updatePrivacy(patch).catch((e) => notify(errorText(e), 'error'));
  const ic = (I: typeof IconLock) => <I width={17} height={17} />;

  return (
    <Page title="Settings">
      <button className="card mb-7 flex w-full items-center gap-4 p-4 text-left transition active:scale-[0.99]" onClick={() => {
          // Show the saved number in its country with national digits, not "+91" twice.
          const saved = splitPhone(me?.phone);
          if (saved) setCountry(saved.country);
          setPhone(saved?.national ?? '');
          setEditing(true);
        }}>
        <Avatar name={me?.displayName || '?'} size={64} userId={me?.id} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[21px] font-semibold tracking-[-0.02em]">{me?.displayName}</div>
          <div className="truncate text-[14px] muted">{me?.email}</div>
          {me?.about && <div className="truncate text-[13px] text-ink-400">{me.about}</div>}
        </div>
        <IconChevron width={18} height={18} className="text-ink-300" />
      </button>
      {editing && (
        <Sheet title="Edit profile" onClose={() => setEditing(false)}>
          <div className="mb-5 flex justify-center">
            <ProfilePhoto name={name} size={92} />
          </div>
          <div className="space-y-2.5">
            <input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" />
            <input className="input" value={about} maxLength={140} onChange={(e) => setAbout(e.target.value)} placeholder="About" aria-label="About" />
            <div className="pt-2">
              <div className="mb-1.5 px-1 text-[13px] font-medium text-ink-500">Phone number (optional)</div>
              <PhoneField country={country} onCountry={setCountry} value={phone} onChange={setPhone} size="md" />
              <p className="mt-1.5 px-1 text-[12.5px] leading-snug text-ink-400">Lets people who have your number find you. It isn’t verified and is never shown to others. Leave empty to stay findable only by email.</p>
            </div>
            <p className="px-1 pt-1 text-[13px] muted">Signed in as {me?.email}</p>
            <button
              className="btn-primary w-full !py-3.5"
              disabled={!name.trim()}
              onClick={async () => {
                try {
                  const e164 = phone.trim() ? phoneE164(phone, country) : null;
                  if (phone.trim() && !e164) throw new Error('That number doesn’t look right for the selected country.');
                  await actions.saveProfile(name.trim(), about.trim(), e164);
                  notify('Profile saved');
                  setEditing(false);
                } catch (e) {
                  notify(errorText(e), 'error');
                }
              }}
            >
              Save
            </button>
          </div>
        </Sheet>
      )}

      {blocked && <BlockedPeople onClose={() => setBlocked(false)} />}
      {changingPassword && <ChangePassword onClose={() => setChangingPassword(false)} />}
      {wallpaper && <WallpaperSheet onClose={() => setWallpaper(false)} />}
      <Section title="Appearance">
        <div className="space-y-4 p-4">
          <Segmented
            label="Theme"
            value={prefs.theme}
            options={[
              ['light', 'Light'],
              ['dark', 'Dark'],
              ['system', 'Auto'],
            ]}
            onChange={(v) => actions.setPrefs({ theme: v })}
          />
          <div>
            <div className="mb-2.5 text-[13px] font-medium muted">Accent</div>
            <div className="flex flex-wrap gap-3">
              {ACCENTS.map(([id, label, a, b]) => (
                <button
                  key={id}
                  onClick={() => actions.setPrefs({ accent: id })}
                  aria-label={label}
                  aria-pressed={prefs.accent === id}
                  title={label}
                  className={`h-10 w-10 rounded-full transition duration-300 active:scale-90 ${prefs.accent === id ? 'scale-110 ring-[3px] ring-offset-[3px] ring-offset-white dark:ring-offset-ink-900' : ''}`}
                  style={{ background: a, ['--tw-ring-color' as string]: a }}
                />
              ))}
            </div>
          </div>
        </div>
      </Section>

      <Section title="Notifications">
        <Toggle
          icon={ic(IconBell)}
          tint="#ef4444"
          label="Notifications"
          checked={prefs.notifications}
          onChange={async (v) => {
            if (v && 'Notification' in window && Notification.permission !== 'granted') {
              try {
                await turnOnNotifications();
              } catch (e) {
                notify(errorText(e), 'error');
              }
            }
            void actions.setPrefs({ notifications: v });
          }}
        />
        <Toggle icon={ic(IconEye)} tint="#ff9f0a" label="Show previews" hint="Sender and text in notifications. Hidden chats never show them." checked={prefs.notificationPreviews} onChange={(v) => actions.setPrefs({ notificationPreviews: v })} />
        <Toggle icon={ic(IconBell)} label="Sounds" checked={prefs.sounds} onChange={(v) => actions.setPrefs({ sounds: v })} />
        <PushToggle />
      </Section>

      <Section title="Privacy" footer="“My contacts” currently behaves like “Everyone” on the server until server-side contact lists ship.">
        <Select icon={ic(IconClock)} description="Who can see since when you've been busy (offline)." label="Busy since" value={(privacy.lastSeen as 'everyone') ?? 'everyone'} options={VIS} onChange={(v) => savePrivacy({ lastSeen: v })} />
        <Select icon={ic(IconGamepad)} description="Who sees “playing…” on your name while you're in a game." label="Show what I'm playing" value={(privacy.activity as 'everyone') ?? 'everyone'} options={VIS} onChange={(v) => savePrivacy({ activity: v })} />
        <Select icon={ic(IconOnline)} description="Who can see when you’re online right now." label="Online status" value={(privacy.online as 'everyone') ?? 'everyone'} options={VIS} onChange={(v) => savePrivacy({ online: v })} />
        <Select icon={ic(IconUser)} description="Who can see your name and about text." label="Profile details" value={(privacy.profilePhoto as 'everyone') ?? 'everyone'} options={VIS} onChange={(v) => savePrivacy({ profilePhoto: v })} />
        <Select icon={ic(IconChat)} description="Who can start a new conversation with you." label="Who can contact me" value={(privacy.whoCanContact as 'everyone') ?? 'everyone'} options={VIS} onChange={(v) => savePrivacy({ whoCanContact: v })} />
        <Toggle icon={ic(IconCheck)} hint="If off, you won’t see other people’s either." label="Read receipts" checked={privacy.readReceipts !== false} onChange={(v) => savePrivacy({ readReceipts: v })} />
        <Toggle icon={ic(IconKeyboard)} label="Typing indicators" checked={privacy.typingIndicators !== false} onChange={(v) => savePrivacy({ typingIndicators: v })} />
        <Row icon={ic(IconUser)} title="Blocked people" chevron onClick={() => setBlocked(true)} />
      </Section>

      <Section title="App lock" footer="The PIN and lock time apply to all your signed-in devices. Fingerprint or face is set up on each device. Hidden chats need this PIN. Browsers cannot block screenshots, so CONNECT does not claim to.">
        {lock ? (
          <>
            <Select
              icon={ic(IconLock)}
              tint="#34c759"
              label="Lock after"
              description="CONNECT asks for your PIN after it has been in the background this long."
              value={String(lock.timeoutSec)}
              options={[
                ['0', 'Immediately'],
                ['60', '1 minute'],
                ['300', '5 minutes'],
                ['1800', '30 minutes'],
              ]}
              onChange={async (v) => {
                await setLockTimeout(Number(v));
                setLock(await getLock());
                void syncAppLock();
              }}
            />
            <BiometricToggle enabled={!!lock.biometricId} onChange={async () => setLock(await getLock())} />
            <Row
              danger
              icon={<IconLock width={17} height={17} />}
              title="Turn off app lock"
              onClick={async () => {
                await removePin();
                setLock(undefined);
                void syncAppLock();
                useApp.setState({ locked: false, hiddenUnlocked: false });
                notify('App lock removed');
              }}
            />
          </>
        ) : (
          <form
            className="flex items-center gap-2 p-3"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await setPin(pin, 300);
                void syncAppLock();
                setPinInput('');
                setLock(await getLock());
                notify('App lock enabled. Hidden chats now require this PIN.');
              } catch (err) {
                notify(errorText(err), 'error');
              }
            }}
          >
            <input className="input" type="password" inputMode="numeric" placeholder="New PIN (4–12 digits)" aria-label="New PIN" value={pin} onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))} />
            <button className="btn-primary shrink-0" disabled={pin.length < 4}>
              Set PIN
            </button>
          </form>
        )}
      </Section>

      <Section title="Linked devices" footer="Sync sends this device's chats to your other devices and brings theirs here, end-to-end encrypted. Removing a device destroys its keys and any messages waiting for it.">
        {devices.length > 1 && (
          <Row
            icon={ic(IconChat)}
            tint="#30d158"
            title="Sync chats with my other devices"
            detail={historySyncing ? 'Syncing…' : 'Makes every device show the same chats'}
            chevron
            onClick={() =>
              void syncHistoryWithOwnDevices()
                .then((ok) => notify(ok ? 'Sync started. Your other devices will send their chats when they are online.' : 'No other device is signed in.'))
                .catch((e) => notify(errorText(e), 'error'))
            }
          />
        )}
        {devices.map((d) => (
          <Row key={d.id} icon={ic(IconDevices)} tint="#0a84ff" title={d.current ? `${d.name} · This device` : d.name} detail={`${d.platform} · linked ${new Date(d.createdAt).toLocaleDateString()}${d.lastSeenAt ? ` · active ${new Date(d.lastSeenAt).toLocaleDateString()}` : ''}`}>
            {!d.current && (
              <button
                className="rounded-full px-3 py-1 text-[13px] font-semibold text-[#ef4444] transition hover:bg-[#ef4444]/10"
                onClick={async () => {
                  if (!confirm(`Sign out "${d.name}"? Its keys and pending messages will be destroyed.`)) return;
                  await client.revokeDevice(d.id).catch((e) => notify(errorText(e), 'error'));
                  void loadDevices();
                }}
              >
                Remove
              </button>
            )}
          </Row>
        ))}
      </Section>

      <Section title="Chats & media" footer="Translation runs only on this device using the browser's built-in model when available. Message text is never sent to a translation service.">
        <Row icon={ic(IconImage)} title="Default wallpaper" value={presetById(prefs.wallpaper)?.name ?? 'None'} chevron onClick={() => setWallpaper(true)} />
        <Select
          icon={ic(IconGlobe)}
          description="Language that “Translate” in a message’s menu converts into, on this device."
          label="Translate to"
          value={prefs.translateTo}
          options={[
            ['en', 'English'],
            ['es', 'Spanish'],
            ['fr', 'French'],
            ['de', 'German'],
            ['hi', 'Hindi'],
            ['te', 'Telugu'],
            ['ar', 'Arabic'],
            ['zh', 'Chinese'],
            ['ja', 'Japanese'],
            ['pt', 'Portuguese'],
          ]}
          onChange={(v) => actions.setPrefs({ translateTo: v })}
        />
        <Select
          icon={ic(IconDownload)}
          description="Photos and voice notes up to this size download automatically. Larger files wait for a tap."
          label="Auto-download"
          value={String(prefs.autoDownloadMB)}
          options={[
            ['0', 'Never', 'Tap each file to download it'],
            ['1', 'Up to 1 MB', 'Voice notes and small photos'],
            ['5', 'Up to 5 MB', 'Most photos'],
            ['25', 'Up to 25 MB', 'Photos and short videos'],
          ]}
          onChange={(v) => actions.setPrefs({ autoDownloadMB: Number(v) })}
        />
        <Toggle icon={ic(IconSparkle)} label="Compress photos" hint="Resizes large JPEG/WebP photos to 2048 px." checked={prefs.compressImages} onChange={(v) => actions.setPrefs({ compressImages: v })} />
        <Toggle icon={ic(IconLeaf)} label="Data saver" hint="No automatic media downloads." checked={prefs.dataSaver} onChange={(v) => actions.setPrefs({ dataSaver: v })} />
        <Row
          icon={ic(IconDatabase)}
          title="Storage"
          detail={`${storage.messages} messages${storage.media ? ` · ${storage.media.count} media (${formatBytes(storage.media.bytes)})` : ''}${storage.usage ? ` · ${(storage.usage / 1024 / 1024).toFixed(1)} MB total` : ''}`}
        >
          <button
            className="rounded-full px-3 py-1 text-[13px] font-semibold text-accent transition hover:bg-accent/10"
            onClick={async () => {
              if (!confirm('Remove downloaded photos, videos, voice notes and files from this device? You can download them again while they remain on the server (30 days).')) return;
              await actions.clearDownloadedMedia();
              setStorage({ ...storage, media: await actions.mediaUsage() });
              notify('Downloaded media cleared');
            }}
          >
            Clear media
          </button>
        </Row>
      </Section>

      <Section title="Encrypted backup">
        <BackupPanel />
      </Section>

      <Section title="Account">
        <Row icon={ic(IconMail)} title="Email" value={me?.email} />
        <Row icon={ic(IconKey)} title="Change password" chevron onClick={() => setChangingPassword(true)} />
        <Row icon={ic(IconLogout)} tint="#8e8e93" title="Sign out of this device" onClick={() => confirm('Sign out of this device? The chats stored on it are erased. They stay on your other signed-in devices and in any backup you made.') && void actions.logout()} />
        <Row
          danger
          icon={ic(IconTrash)}
          title="Delete account"
          onClick={async () => {
            if (!confirm('Delete your account permanently? All devices are signed out and undelivered messages are destroyed. This cannot be undone.')) return;
            try {
              await client.api('/users/me', { method: 'DELETE' });
            } catch (e) {
              notify(errorText(e), 'error');
            }
          }}
        />
      </Section>
      <p className="pb-4 text-center text-[12px] muted">CONNECT · end-to-end encrypted with the Signal protocol</p>
    </Page>
  );
}

function BiometricToggle({ enabled, onChange }: { enabled: boolean; onChange: () => void }) {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    void biometricAvailable().then(setAvailable);
  }, []);
  if (available === false) return <Row icon={<IconFingerprint width={17} height={17} />} title="Biometric unlock" detail="Not available on this device or browser." />;
  return (
    <Toggle
      icon={<IconFingerprint width={17} height={17} />}
      label="Biometric unlock"
      hint="Windows Hello, Touch ID or Android screen lock. Your PIN still works."
      checked={enabled}
      onChange={async (v) => {
        try {
          if (v) await enableBiometric();
          else await disableBiometric();
          onChange();
        } catch (e) {
          notify(errorText(e), 'error');
        }
      }}
    />
  );
}

function BackupPanel() {
  const [pass, setPass] = useState('');
  const [media, setMedia] = useState(false);
  const [busy, setBusy] = useState('');
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-3 p-4">
      <p className="text-[13px] leading-snug muted">
        Saves your message history and settings to a file encrypted with your passphrase (Argon2id + XChaCha20-Poly1305). Nothing is uploaded. Keep the passphrase safe — without it the backup cannot be opened, by you or anyone else.
      </p>
      <input className="input" type="password" placeholder="Backup passphrase (10+ characters)" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" />
      <div className="flex items-center justify-between gap-3 px-1 text-[15px]">
        Include downloaded media
        <Switch checked={media} onChange={setMedia} label="Include downloaded media" />
      </div>
      <div className="flex gap-2">
        <button
          className="btn-primary flex-1"
          disabled={pass.length < 10 || !!busy}
          onClick={async () => {
            setBusy('Encrypting…');
            try {
              const blob = await actions.exportBackup(pass, media);
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `connect-backup-${new Date().toISOString().slice(0, 10)}.cnbk`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
              notify('Encrypted backup saved.');
            } catch (e) {
              notify(errorText(e), 'error');
            } finally {
              setBusy('');
            }
          }}
        >
          {busy || 'Create backup'}
        </button>
        <button className="btn-tonal flex-1" disabled={pass.length < 10 || !!busy} onClick={() => file.current?.click()}>
          Restore…
        </button>
        <input
          ref={file}
          type="file"
          accept=".cnbk,application/octet-stream"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy('Decrypting…');
            try {
              const n = await actions.importBackup(f, pass);
              notify(`Restored ${n} messages.`);
            } catch (err) {
              notify(errorText(err), 'error');
            } finally {
              setBusy('');
            }
          }}
        />
      </div>
    </div>
  );
}

function PushToggle() {
  const [state, setState] = useState<'unsupported' | 'inactive' | 'unconfigured' | 'on' | 'off' | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    void pushState().then(setState);
  }, []);
  const row = (detail: string) => <Row icon={<IconDevices width={17} height={17} />} title="When CONNECT is closed" detail={detail} />;
  if (state === null) return null;
  const ios = /iPhone|iPad/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;
  if (state === 'unsupported') return row(ios ? 'On iPhone: Share → Add to Home Screen, open CONNECT from there, then turn this on.' : 'This browser does not support background notifications.');
  if (state === 'inactive') return row('Reload CONNECT once to finish installing, then turn this on.');
  if (state === 'unconfigured') return row('Not set up on this server yet.');
  const blocked = 'Notification' in window && Notification.permission === 'denied';
  return (
    <>
      <Toggle
        icon={<IconDevices width={17} height={17} />}
        label="When CONNECT is closed"
        hint={blocked ? 'Blocked in your browser: allow notifications for this site in its settings, then turn this on.' : 'Pushes carry no sender or text — only a wake-up signal.'}
        checked={state === 'on'}
        onChange={async (v) => {
          try {
            setState(v ? await enablePush() : await disablePush());
          } catch (e) {
            notify(errorText(e), 'error');
          }
        }}
      />
      {state === 'on' && (
        <Row
          icon={<IconBell width={17} height={17} />}
          title={testing ? 'Test coming in 6 seconds — close or lock now' : 'Send test notification'}
          detail="Arrives after 6 seconds, so you can close the app first."
          onClick={async () => {
            try {
              setTesting(true);
              await testPush();
              setTimeout(() => setTesting(false), 7000);
            } catch (e) {
              setTesting(false);
              notify(errorText(e), 'error');
            }
          }}
        />
      )}
    </>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Sheet title="Change password" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next.length < 8) return setError('Use at least 8 characters.');
          setBusy(true);
          setError('');
          try {
            await client.changePassword(current, next);
            notify('Password changed');
            onClose();
          } catch (err) {
            setError(errorText(err));
            setBusy(false);
          }
        }}
      >
        <PasswordField label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
        <PasswordField label="New password" value={next} onChange={setNext} autoComplete="new-password" meter />
        {error && <p className="px-1 text-[13px] text-[#ef4444]">{error}</p>}
        <p className="px-1 text-[12.5px] leading-snug text-ink-400">Forgot it? Sign out, then choose “Forgot password?” on the sign-in screen. Your messages are protected by your device keys, not your password, so changing it never affects them.</p>
        <button className="btn-primary w-full !py-3.5" disabled={busy || !current || next.length < 8}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </Sheet>
  );
}
