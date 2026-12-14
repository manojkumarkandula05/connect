import { useRef, useState } from 'react';
import { actions, errorText, notify, useApp } from '../lib/engine';
import { Avatar, Group, Row, Sheet } from './kit';
import { IconCamera, IconImage, IconTrash } from './icons';

/** Your avatar with a camera badge: tap to choose, change or remove your profile photo. */
export function ProfilePhoto({ name, size }: { name: string; size: number }) {
  const me = useApp((s) => s.me);
  const has = useApp((s) => (me ? !!s.avatarUrls[me.id] : false));
  const input = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      await actions.setProfilePhoto(file);
      notify('Profile photo updated');
    } catch (e) {
      notify(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="group relative rounded-full transition active:scale-95" onClick={() => (has ? setMenu(true) : input.current?.click())} aria-label={has ? 'Change profile photo' : 'Add profile photo'} disabled={busy}>
        <div className={busy ? 'animate-pulse' : ''}>
          <Avatar name={name || '?'} size={size} userId={me?.id} />
        </div>
        <span className="absolute bottom-0 right-0 grid place-items-center rounded-full bg-accent text-ink-950 ring-4 ring-white transition group-hover:scale-105 dark:ring-ink-900" style={{ width: Math.max(30, size * 0.32), height: Math.max(30, size * 0.32) }}>
          <IconCamera width={Math.max(15, size * 0.16)} height={Math.max(15, size * 0.16)} strokeWidth={2} />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/*"
        hidden
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {menu && (
        <Sheet title="Profile photo" onClose={() => setMenu(false)}>
          <Group footer="Who can see it is set in Settings → Privacy → Profile photo.">
            <Row icon={<IconImage width={17} height={17} />} title="Choose a new photo" onClick={() => (setMenu(false), input.current?.click())} />
            <Row
              danger
              icon={<IconTrash width={17} height={17} />}
              title="Remove photo"
              onClick={async () => {
                setMenu(false);
                try {
                  await actions.removeProfilePhoto();
                  notify('Profile photo removed');
                } catch (e) {
                  notify(errorText(e), 'error');
                }
              }}
            />
          </Group>
        </Sheet>
      )}
    </>
  );
}
