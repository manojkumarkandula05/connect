import { describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup } from './backup';

const fast = { opslimit: 1, memlimit: 8 * 1024 * 1024 };
const PASS = 'correct horse battery';

describe('encrypted backups', () => {
  it('round-trips small and multi-record payloads without leaking plaintext', async () => {
    for (const data of [{ messages: [] }, { messages: Array.from({ length: 4000 }, (_, i) => ({ id: i, body: `secret message ${i} `.repeat(10) })) }]) {
      const file = await encryptBackup(data, PASS, fast);
      expect(Buffer.from(file).includes(Buffer.from('secret message'))).toBe(false);
      expect(await decryptBackup(file, PASS)).toEqual(data);
    }
  });

  it('rejects a wrong passphrase, tampering, truncation, appended data and weak passphrases', async () => {
    const data = { messages: Array.from({ length: 3000 }, (_, i) => ({ id: i, body: 'x'.repeat(100) })) };
    const file = await encryptBackup(data, PASS, fast);
    await expect(decryptBackup(file, 'wrong passphrase!')).rejects.toMatchObject({ code: 'wrong_passphrase' });
    const flipped = file.slice();
    flipped[flipped.length - 5]! ^= 1;
    await expect(decryptBackup(flipped, PASS)).rejects.toMatchObject({ code: 'corrupt' });
    await expect(decryptBackup(file.slice(0, file.length - 100), PASS)).rejects.toMatchObject({ code: 'corrupt' });
    // Dropping the final record entirely must not be accepted as a shorter valid backup.
    const firstLen = new DataView(file.buffer, file.byteOffset).getUint32(5 + 16 + 8 + 24);
    await expect(decryptBackup(file.slice(0, 5 + 16 + 8 + 24 + 4 + firstLen), PASS)).rejects.toMatchObject({ code: 'corrupt' });
    await expect(decryptBackup(new Uint8Array([...file, 0, 0, 0, 1, 9]), PASS)).rejects.toMatchObject({ code: 'corrupt' });
    await expect(decryptBackup(new TextEncoder().encode('hello world, not a backup at all.......................................'), PASS)).rejects.toMatchObject({ code: 'bad_format' });
    await expect(encryptBackup(data, 'short', fast)).rejects.toMatchObject({ code: 'weak_passphrase' });
  });
});
