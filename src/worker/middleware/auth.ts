import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../types';

export const PARENT_COOKIE_NAME = 'onthi_parent_session';
const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60; // 7 ngày

interface SessionPayload {
  role: 'parent';
  iat: number;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const base64 = padded + '='.repeat(padLen);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * So sánh 2 chuỗi theo thời gian hằng số (băm SHA-256 trước để tránh lộ độ dài).
 */
export async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);

  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function createParentSessionToken(secret: string): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    role: 'parent',
    iat: nowSec,
    exp: nowSec + SESSION_MAX_AGE_SEC,
  };

  const payloadEncoded = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadEncoded));
  const signatureEncoded = bytesToBase64Url(new Uint8Array(signatureBuffer));

  return `${payloadEncoded}.${signatureEncoded}`;
}

export async function verifyParentSessionToken(
  token: string | undefined,
  secret: string | undefined
): Promise<boolean> {
  if (!token || !secret) {
    return false;
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }

  const [payloadEncoded, signatureEncoded] = parts;
  if (!payloadEncoded || !signatureEncoded) {
    return false;
  }

  const signatureBytes = base64UrlToBytes(signatureEncoded);
  if (!signatureBytes) {
    return false;
  }

  try {
    const key = await importHmacKey(secret);
    const validSignature = await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBytes,
      encoder.encode(payloadEncoded)
    );
    if (!validSignature) {
      return false;
    }

    const payloadBytes = base64UrlToBytes(payloadEncoded);
    if (!payloadBytes) {
      return false;
    }

    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<SessionPayload>;
    const nowSec = Math.floor(Date.now() / 1000);

    return parsed.role === 'parent' && typeof parsed.exp === 'number' && parsed.exp > nowSec;
  } catch {
    return false;
  }
}

function isHttpsRequest(c: Context<AppEnv>): boolean {
  try {
    const url = new URL(c.req.url);
    return url.protocol === 'https:';
  } catch {
    return true;
  }
}

export function setParentSessionCookie(c: Context<AppEnv>, token: string): void {
  setCookie(c, PARENT_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttpsRequest(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearParentSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, PARENT_COOKIE_NAME, {
    path: '/',
    secure: isHttpsRequest(c),
    sameSite: 'Lax',
  });
}

export async function isParentAuthenticated(c: Context<AppEnv>): Promise<boolean> {
  const token = getCookie(c, PARENT_COOKIE_NAME);
  return verifyParentSessionToken(token, c.env.SESSION_SECRET);
}

export const requireParentAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.env.SESSION_SECRET) {
    return c.json(
      {
        ok: false,
        error: 'Hệ thống chưa cấu hình khóa phiên đăng nhập (SESSION_SECRET).',
      },
      500
    );
  }

  const authenticated = await isParentAuthenticated(c);
  if (!authenticated) {
    return c.json(
      {
        ok: false,
        error: 'Vui lòng đăng nhập mã PIN Phụ huynh để thực hiện thao tác này.',
      },
      401
    );
  }

  c.set('isParent', true);
  await next();
};
