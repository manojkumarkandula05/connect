import { useEffect, useState } from 'react';
import { actions, errorText, useApp } from '../lib/engine';
import { Avatar, Group, Page, Row, Switch } from './kit';

type Battery = { level: number };

export function Sos() {
  const { conversations, prefs, connection, liveSos } = useApp();
  const [live, setLive] = useState(true);
  const contacts = conversations.filter((c) => c.emergencyContact);
  const [body, setBody] = useState(prefs.sosTemplate);
  const [includeLocation, setIncludeLocation] = useState(true);
  const [state, setState] = useState<'idle' | 'locating' | 'sending' | 'queued'>('idle');
  const [error, setError] = useState('');

  async function send() {
    setError('');
    let location: { lat: number; lng: number; accuracy?: number } | undefined;
    if (includeLocation && 'geolocation' in navigator) {
      setState('locating');
      location = await new Promise((resolve) =>
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
          () => resolve(undefined),
          { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
        ),
      );
      if (!location) setError('Location unavailable or permission denied — sending without it.');
    }
    let battery: number | undefined;
    if (prefs.shareBattery) {
      battery = await (navigator as { getBattery?: () => Promise<Battery> })
        .getBattery?.()
        .then((b) => b.level)
        .catch(() => undefined);
    }
    setState('sending');
    try {
      await actions.sendSos(
        contacts.map((c) => c.peer),
        body.trim() || prefs.sosTemplate,
        location,
        battery,
        includeLocation && live,
      );
      setState('queued');
    } catch (e) {
      setError(errorText(e));
      setState('idle');
    }
  }

  const sending = state === 'locating' || state === 'sending';
  return (
    <Page title="Emergency" sub="A priority, end-to-end encrypted alert to the people you trust.">
      <div className="mb-7 flex flex-col items-center py-4">
        <button
          className="group relative flex h-48 w-48 items-center justify-center rounded-full transition duration-300 active:scale-95 disabled:opacity-50"
          disabled={!contacts.length || sending}
          onClick={send}
          aria-label="Send SOS"
        >
          <span className={`absolute inset-0 rounded-full bg-[#ef4444]/15 ${contacts.length && !sending ? 'animate-ping [animation-duration:2.4s]' : ''}`} />
          <span className="absolute inset-3 rounded-full bg-[#ef4444]/20" />
          <span className="relative flex h-36 w-36 flex-col items-center justify-center rounded-full bg-[#ef4444] text-white shadow-[0_24px_50px_-14px_#ef4444]">
            <span className="text-[34px] font-bold tracking-[0.04em]">SOS</span>
            <span className="text-[12px] font-semibold opacity-85">{state === 'locating' ? 'Locating…' : state === 'sending' ? 'Sending…' : 'Tap to send'}</span>
          </span>
        </button>
        {state === 'queued' && (
          <p className="mt-5 max-w-xs animate-pop rounded-2xl bg-accent/12 px-4 py-3 text-center text-[14px] font-medium text-ink-800 dark:text-ink-100">
            {connection === 'online' ? 'SOS sent. Track delivery and acknowledgement in each chat.' : 'No connection: your SOS is queued with top priority and sends the moment you’re back online.'}
          </p>
        )}
        {error && <p className="mt-4 text-center text-[14px] text-[#ef4444]">{error}</p>}
      </div>

      {liveSos && <LiveCard />}

      <Group title="Sends to" footer={contacts.length === 0 ? 'Open a chat → tap the name → “Make emergency contact”.' : undefined}>
        {contacts.length === 0 ? (
          <div className="px-4 py-3.5 text-[15px] muted">No emergency contacts yet</div>
        ) : (
          <div className="flex flex-wrap gap-2 p-3">
            {contacts.map((c) => (
              <span key={c.peer} className="flex items-center gap-2 rounded-full bg-black/[0.04] py-1 pl-1 pr-3 text-[14px] font-medium dark:bg-white/[0.07]">
                <Avatar name={c.name} size={26} userId={c.peer} />
                {c.name}
              </span>
            ))}
          </div>
        )}
      </Group>

      <Group title="Message">
        <textarea className="block w-full resize-none bg-transparent px-4 py-3.5 text-[15px] outline-none" rows={3} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} aria-label="SOS message" />
        <Row title="Include my location">
          <Switch checked={includeLocation} onChange={setIncludeLocation} label="Include my location" />
        </Row>
        <Row title="Share live location for 7 hours" detail={includeLocation ? 'Keeps updating where you are. You can stop it any time.' : 'Needs “Include my location”.'}>
          <Switch checked={includeLocation && live} disabled={!includeLocation} onChange={setLive} label="Share live location for 7 hours" />
        </Row>
        <Row title="Include battery level">
          <Switch checked={prefs.shareBattery} onChange={(v) => actions.setPrefs({ shareBattery: v })} label="Include battery level" />
        </Row>
      </Group>
      <p className="rounded-[18px] bg-amber-400/12 px-4 py-3 text-[13px] leading-snug text-amber-800 dark:text-amber-200">
        CONNECT does not contact emergency services. If you are in danger, call your local emergency number first.
      </p>
    </Page>
  );
}

function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min ago`;
}

/** Shown while this device is sharing its live location after an SOS. */
function LiveCard() {
  const liveSos = useApp((s) => s.liveSos)!;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const left = liveSos.until - Date.now();
  const mins = Math.max(0, Math.ceil(left / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return (
    <div className="mb-6 animate-pop rounded-[22px] border border-[#ef4444]/30 bg-[#ef4444]/[0.07] p-4">
      <div className="flex items-center gap-3">
        <span className="relative flex h-3 w-3">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ef4444] opacity-60" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-[#ef4444]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15.5px] font-semibold">Sharing live location</div>
          <div className="text-[13px] muted">
            {h > 0 ? `${h} h ${m} min` : `${m} min`} left · until {new Date(liveSos.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            {liveSos.lastSentAt ? ` · updated ${ago(Date.now() - liveSos.lastSentAt)}` : ' · waiting for a location fix'}
          </div>
        </div>
        <button className="btn-danger shrink-0 !px-4 !py-2 !text-[13.5px]" onClick={() => void actions.stopLiveSos()}>
          Stop
        </button>
      </div>
      {liveSos.error && <p className="mt-3 text-[13px] font-medium text-[#ef4444]">{liveSos.error}</p>}
      <p className="mt-3 text-[12.5px] leading-snug muted">Keep CONNECT open (it can stay in the background on a computer). Phones pause location for closed apps, so sharing resumes when you open CONNECT again, until the 7 hours are up.</p>
    </div>
  );
}
