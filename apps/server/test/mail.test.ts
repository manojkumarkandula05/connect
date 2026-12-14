import { describe, expect, it } from 'vitest';
import { BrevoMailProvider, parseFrom } from '../src/auth/mail';
import { loadConfig } from '../src/config';
import { TEST_ENV } from './helpers';

const cfg = loadConfig({ ...TEST_ENV, MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'test-key', MAIL_FROM: 'CONNECT <sender@example.com>' });

describe('Brevo email over HTTPS', () => {
  it('splits the From address', () => {
    expect(parseFrom('CONNECT <a@b.co>')).toEqual({ name: 'CONNECT', email: 'a@b.co' });
    expect(parseFrom('a@b.co')).toEqual({ email: 'a@b.co' });
  });

  it('sends the code email through the Brevo API with the key in a header', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ messageId: 'x' }), { status: 201 });
    }) as unknown as typeof fetch;
    await new BrevoMailProvider(cfg, fake).sendCode('to@example.com', '123456', 'signup');
    expect(calls[0]!.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((calls[0]!.init.headers as Record<string, string>)['api-key']).toBe('test-key');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ sender: { name: 'CONNECT', email: 'sender@example.com' }, to: [{ email: 'to@example.com' }], subject: 'Confirm your email for CONNECT' });
    expect(body.htmlContent).toContain('123456');
  });

  it('reports a refusal instead of hanging', async () => {
    const fake = (async () => new Response(JSON.stringify({ message: 'Key not found' }), { status: 401 })) as unknown as typeof fetch;
    await expect(new BrevoMailProvider(cfg, fake).sendAlreadyRegistered('to@example.com')).rejects.toThrow('Brevo answered 401: Key not found');
  });

  it('requires an API key', () => {
    expect(() => loadConfig({ ...TEST_ENV, MAIL_PROVIDER: 'brevo' })).toThrow(/BREVO_API_KEY/);
  });
});
