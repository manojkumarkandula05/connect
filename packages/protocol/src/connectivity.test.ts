import { describe, expect, it } from 'vitest';
import { checkCapability, toE164 } from './index';

describe('transport capabilities', () => {
  it('limits small files on the local network', () => {
    expect(checkCapability('local', 'small_file', { sizeBytes: 10_000 }).allowed).toBe(true);
    expect(checkCapability('local', 'small_file', { sizeBytes: 600_000 }).allowed).toBe(false);
  });

  it('local network disallows calls and voice notes', () => {
    expect(checkCapability('local', 'audio_call').allowed).toBe(false);
    expect(checkCapability('local', 'voice_note').allowed).toBe(false);
    expect(checkCapability('local', 'text').allowed).toBe(true);
  });

  it('internet allows everything', () => {
    expect(checkCapability('internet', 'video_call', { isGroup: true }).allowed).toBe(true);
  });
});

describe('phone normalisation', () => {
  it('normalises numbers to E.164', () => {
    expect(toE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(toE164('(415) 555-2671', 'US')).toBe('+14155552671');
    expect(toE164('12345')).toBeNull();
  });
});
