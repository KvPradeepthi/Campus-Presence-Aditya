import { describe, expect, it } from 'vitest';
import {
  MIN_OTP_SECRET_LENGTH,
  MIN_OUTBOX_KEY_LENGTH,
  clientIp,
  decryptOutboxPayload,
  encryptOutboxPayload,
  generateOtpCode,
  generateSalt,
  getOtpSecret,
  getOutboxEncryptionKey,
  hmacDigest,
  isValidIdentifier,
  isValidPassword,
  maskEmail,
  normalizeIdentifier,
  outboxAad,
  safeEqualHex,
} from '../../api/_lib/auth-server';
import { POST as chatPost } from '../../api/chat';

describe('auth verification crypto and validation helpers', () => {
  it('normalizes and validates institutional identifiers', () => {
    expect(normalizeIdentifier(' 22a91a1201 ')).toBe('22A91A1201');
    expect(isValidIdentifier('22A91A1201')).toBe(true);
    expect(isValidIdentifier('DEMO-OFF-01')).toBe(true);
    expect(isValidIdentifier('A')).toBe(false);
    expect(isValidIdentifier('-BAD')).toBe(false);
  });

  it('enforces password complexity bounds', () => {
    expect(isValidPassword('Short1')).toBe(false);
    expect(isValidPassword('onlyletters')).toBe(false);
    expect(isValidPassword('12345678')).toBe(false);
    expect(isValidPassword('Campus2026')).toBe(true);
  });

  it('masks institutional emails without revealing full addresses', () => {
    expect(maskEmail('22a91a1201@aec.edu.in')).toBe('22***01@aec.edu.in');
    expect(maskEmail('ab@aec.edu.in')).toBe('a***@aec.edu.in');
    expect(maskEmail('raja@adityauniversity.in')).toBe('r***a@adityauniversity.in');
  });

  it('generates 6-digit OTPs and verifies constant-time HMAC digests', () => {
    const otp = generateOtpCode();
    expect(otp).toMatch(/^\d{6}$/);
    const salt = generateSalt();
    const secret = 'test-secret-with-sufficient-entropy-1234';
    const h1 = hmacDigest(otp, salt, secret);
    const h2 = hmacDigest(otp, salt, secret);
    const wrong = hmacDigest('000000', salt, secret);
    expect(safeEqualHex(h1, h2)).toBe(true);
    if (otp !== '000000') expect(safeEqualHex(h1, wrong)).toBe(false);
  });
  it('enforces a minimum 32-character OTP_HMAC_SECRET', () => {
    const prev = process.env.OTP_HMAC_SECRET;
    try {
      process.env.OTP_HMAC_SECRET = 'too-short-secret';
      expect(() => getOtpSecret()).toThrow(String(MIN_OTP_SECRET_LENGTH));
      process.env.OTP_HMAC_SECRET = 'a'.repeat(MIN_OTP_SECRET_LENGTH);
      expect(getOtpSecret()).toBe('a'.repeat(MIN_OTP_SECRET_LENGTH));
    } finally {
      if (prev === undefined) delete process.env.OTP_HMAC_SECRET;
      else process.env.OTP_HMAC_SECRET = prev;
    }
  });

  it('encrypts outbox payloads with AES-256-GCM, enforces key length, and rejects missing, malformed, or wrong keys', () => {
    const prev = process.env.OUTBOX_ENCRYPTION_KEY;
    try {
      delete process.env.OUTBOX_ENCRYPTION_KEY;
      expect(() => getOutboxEncryptionKey()).toThrow(String(MIN_OUTBOX_KEY_LENGTH));

      process.env.OUTBOX_ENCRYPTION_KEY = '   ';
      expect(() => getOutboxEncryptionKey()).toThrow(String(MIN_OUTBOX_KEY_LENGTH));

      process.env.OUTBOX_ENCRYPTION_KEY = 'short';
      expect(() => getOutboxEncryptionKey()).toThrow(String(MIN_OUTBOX_KEY_LENGTH));

      process.env.OUTBOX_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const aad = outboxAad('student', '22A91A1201', 'register');
      const token = encryptOutboxPayload(
        {
          to: '22a91a1201@aec.edu.in',
          subject: 'Campus Presence verification code: 654321',
          text: 'Your code is 654321',
          html: '<p>654321</p>',
        },
        aad,
      );
      expect(token).toMatch(/^v1:/);
      expect(token).not.toContain('654321');
      expect(token).not.toContain('22a91a1201@aec.edu.in');

      const decrypted = decryptOutboxPayload(token, aad);
      expect(decrypted.to).toBe('22a91a1201@aec.edu.in');
      expect(decrypted.subject).toContain('654321');

      // Wrong AAD must fail authenticated tag verification
      expect(() => decryptOutboxPayload(token, outboxAad('official', '22A91A1201', 'register'))).toThrow();

      // Wrong 32-byte key must fail authenticated decryption
      process.env.OUTBOX_ENCRYPTION_KEY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      expect(() => decryptOutboxPayload(token, aad)).toThrow();

      // Malformed envelopes must fail cleanly
      expect(() => decryptOutboxPayload('not-a-token', aad)).toThrow();
      expect(() => decryptOutboxPayload('v2:a:b:c', aad)).toThrow();
      expect(() => decryptOutboxPayload('v1:short:tag:cipher', aad)).toThrow();

      // Tampered ciphertext under original key must fail
      process.env.OUTBOX_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const tampered = token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
      expect(() => decryptOutboxPayload(tampered, aad)).toThrow();
    } finally {
      if (prev === undefined) delete process.env.OUTBOX_ENCRYPTION_KEY;
      else process.env.OUTBOX_ENCRYPTION_KEY = prev;
    }
  });

  it('extracts trusted platform IP headers and ignores spoofed x-forwarded-for', () => {
    const prevXff = process.env.TRUST_X_FORWARDED_FOR;
    const prevCf = process.env.TRUST_CF_HEADER;
    delete process.env.TRUST_X_FORWARDED_FOR;
    delete process.env.TRUST_CF_HEADER;
    try {
      // Spoofed x-forwarded-for alone must NOT be trusted.
      const spoofReq = new Request('http://localhost/api/auth/request-otp', {
        headers: { 'x-forwarded-for': '198.51.100.99' },
      });
      expect(clientIp(spoofReq)).toBe('untrusted-client');

      // Vercel overwrites x-vercel-forwarded-for / x-real-ip and wins over spoofed x-forwarded-for.
      const vercelReq = new Request('http://localhost/api/auth/request-otp', {
        headers: {
          'x-forwarded-for': '198.51.100.99',
          'x-vercel-forwarded-for': '203.0.113.10, 198.51.100.42',
        },
      });
      expect(clientIp(vercelReq)).toBe('198.51.100.42');

      // x-real-ip fallback when valid, rejected if invalid string.
      const realIpReq = new Request('http://localhost/api/auth/request-otp', {
        headers: { 'x-real-ip': '203.0.113.7' },
      });
      expect(clientIp(realIpReq)).toBe('203.0.113.7');

      const badIpReq = new Request('http://localhost/api/auth/request-otp', {
        headers: { 'x-real-ip': 'not-an-ip' },
      });
      expect(clientIp(badIpReq)).toBe('untrusted-client');

      // cf-connecting-ip requires cf-ray (or explicit TRUST_CF_HEADER=1).
      const spoofCf = new Request('http://localhost/api/auth/request-otp', {
        headers: { 'cf-connecting-ip': '203.0.113.55' },
      });
      expect(clientIp(spoofCf)).toBe('untrusted-client');

      const realCf = new Request('http://localhost/api/auth/request-otp', {
        headers: { 'cf-connecting-ip': '203.0.113.55', 'cf-ray': '8f123abc-MAA' },
      });
      expect(clientIp(realCf)).toBe('203.0.113.55');

      // Explicit single-proxy TRUST_X_FORWARDED_FOR picks rightmost IP, never spoofed leftmost.
      process.env.TRUST_X_FORWARDED_FOR = '1';
      const trustedXff = new Request('http://localhost/api/auth/request-otp', {
        headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.88' },
      });
      expect(clientIp(trustedXff)).toBe('203.0.113.88');
    } finally {
      if (prevXff === undefined) delete process.env.TRUST_X_FORWARDED_FOR;
      else process.env.TRUST_X_FORWARDED_FOR = prevXff;
      if (prevCf === undefined) delete process.env.TRUST_CF_HEADER;
      else process.env.TRUST_CF_HEADER = prevCf;
    }
  });
});

describe('/api/chat security gate', () => {
  it('rejects unauthenticated callers when Supabase env is configured', async () => {
    const prevUrl = process.env.VITE_SUPABASE_URL;
    const prevKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    try {
      const req = new Request('http://localhost/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
      });
      const res = await chatPost(req);
      expect([401, 500]).toContain(res.status);
    } finally {
      process.env.VITE_SUPABASE_URL = prevUrl;
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY = prevKey;
    }
  });
});
