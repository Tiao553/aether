import { describe, expect, it } from 'vitest';
import {
  EXIT_CODES,
  ProcessError,
  formatProcessError,
  redactMessage,
  redactValue,
} from '../../src/contracts/exit-codes.js';

describe('Secret redaction hardening (GAP-07)', () => {
  it('redacts Authorization Basic/Digest/Token/Bearer, cookie, set-cookie, and x-api-key headers', () => {
    const basicCred = Buffer.from('user:s3cr3t-pass').toString('base64');
    const authBasic = redactMessage(`Authorization: Basic ${basicCred}`);
    expect(authBasic).toContain('Authorization: Basic [REDACTED]');
    expect(authBasic).not.toContain(basicCred);

    const authDigest = redactMessage(
      'Authorization: Digest username="Mufasa", realm="test", response="deadbeef1234"',
    );
    expect(authDigest).toContain('Authorization: Digest [REDACTED]');
    expect(authDigest).not.toContain('deadbeef1234');

    const authToken = redactMessage('Proxy-Authorization: Token tok_abc_987654');
    expect(authToken).toContain('Proxy-Authorization: Token [REDACTED]');
    expect(authToken).not.toContain('tok_abc_987654');

    const cookie = redactMessage('Cookie: session_id=supersecretcookie; theme=dark');
    expect(cookie).toBe('Cookie:[REDACTED]');
    expect(cookie).not.toContain('supersecretcookie');

    const setCookie = redactMessage('set-cookie: sid=xyz123secret; HttpOnly; Secure');
    expect(setCookie).toBe('set-cookie:[REDACTED]');
    expect(setCookie).not.toContain('xyz123secret');

    const xApiKey = redactMessage('x-api-key: key_live_987654321');
    expect(xApiKey).toBe('x-api-key:[REDACTED]');
    expect(xApiKey).not.toContain('key_live_987654321');

    // Does not redact ordinary English prose
    expect(redactMessage('Basic check failed due to token limit 1200')).toBe(
      'Basic check failed due to token limit 1200',
    );
  });

  it('redacts standalone tokens aligned with check-secrets.mjs without tripping secret scanners', () => {
    // Tokens sintéticos montados dinamicamente para nunca disparar check-secrets / detect-private-key.
    const ghClassic = `${'gh'}${'p_'}${'a'.repeat(36)}`;
    const ghFine = `${'github_'}${'pat_'}${'B'.repeat(24)}`;
    const awsKey = `${'AK'}${'IA'}${'1234567890ABCDEF'}`;
    const slackTok = `${'xo'}${'xb-'}${'1234567890-abcdef'}`;
    const googleKey = `${'AI'}${'za'}${'a'.repeat(35)}`;
    const openaiKey = `${'s'}${'k-'}${'C'.repeat(24)}`;
    const pemHeader = `${'-----BEGIN '}${'RSA PRIVATE KEY-----'}`;
    const pemFooter = `${'-----END '}${'RSA PRIVATE KEY-----'}`;
    const pemBlock = `${pemHeader}\nMIIEpAIBAAKCAQEAtestbody\n${pemFooter}`;

    const cases = [
      { label: 'ghp', raw: `leak ${ghClassic} end`, secret: ghClassic },
      { label: 'github_pat', raw: `leak ${ghFine} end`, secret: ghFine },
      { label: 'AKIA', raw: `leak ${awsKey} end`, secret: awsKey },
      { label: 'slack', raw: `leak ${slackTok} end`, secret: slackTok },
      { label: 'AIza', raw: `leak ${googleKey} end`, secret: googleKey },
      { label: 'sk-', raw: `leak ${openaiKey} end`, secret: openaiKey },
      { label: 'pem-block', raw: `err ${pemBlock} done`, secret: 'MIIEpAIBAAKCAQEAtestbody' },
      { label: 'pem-header', raw: `header ${pemHeader}`, secret: pemHeader },
    ];

    for (const c of cases) {
      const redacted = redactMessage(c.raw);
      expect(redacted, c.label).not.toContain(c.secret);
      expect(redacted, c.label).toContain('[REDACTED');
    }

    const err = new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Failed with ${ghClassic} and Authorization: Basic ${Buffer.from('u:p').toString('base64')}`,
      [{ cookie: 'sid=abc', 'x-api-key': 'secret-k', used_tokens: 420 }],
    );
    const formatted = formatProcessError(err);
    expect(String(formatted['message'])).not.toContain(ghClassic);
    expect(String(formatted['message'])).toContain('Authorization: Basic [REDACTED]');
    const details = formatted['details'] as Array<Record<string, unknown>>;
    expect(details[0]?.['cookie']).toBe('[REDACTED]');
    expect(details[0]?.['x-api-key']).toBe('[REDACTED]');
    expect(details[0]?.['used_tokens']).toBe(420);

    const nested = redactValue({ raw: `key=${openaiKey}` }) as Record<string, unknown>;
    expect(String(nested['raw'])).not.toContain(openaiKey);
  });
});
