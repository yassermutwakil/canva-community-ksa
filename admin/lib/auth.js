/* ============================================================================
   auth.js — one password, a signed session cookie, and a lockout.

   Uses WebCrypto only, so the same file runs in Node 24 and in a Cloudflare
   Worker. The password itself is never stored: only a PBKDF2 hash of it.
   ========================================================================= */

const ITERATIONS = 15000;   /* key stretching; kept inside a Worker's CPU budget */
const KEYLEN = 32;

/* One person, one key, on his own computer: staying signed in matters more than
   a short session. Signing out, changing the key, or deleting the key file all
   end it immediately. */
export const SESSION_DAYS = 365;
export const SESSION_SECONDS = SESSION_DAYS * 24 * 3600;
export const COOKIE = 'cc_admin';

const enc = new TextEncoder();

const toHex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

export function randomHex(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toHex(a);
}

async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(saltHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, key, KEYLEN * 8
  );
  return toHex(bits);
}

/** Make the stored record for a new key. */
export async function hashKey(key) {
  const salt = randomHex(16);
  return { salt, hash: await pbkdf2(key, salt), iterations: ITERATIONS, set: new Date().toISOString() };
}

/** Compare in constant time, so a wrong guess takes the same time as a right one. */
export async function verifyKey(key, record) {
  if (!record || !record.salt || !record.hash) return false;
  const got = await pbkdf2(key, record.salt);
  if (got.length !== record.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ record.hash.charCodeAt(i);
  return diff === 0;
}

/* Deliberately permissive: this is one short key, for one person, on one
   computer. A single word is a fine key here and the rules should not argue
   with him about it. */
export function checkKey(key) {
  const k = typeof key === 'string' ? key : '';
  if (!k.trim()) return 'Type a key first.';
  if (k.length > 200) return 'That key is too long.';
  return null;
}

/* -------------------------------------------------------------------------
   cookies
   ---------------------------------------------------------------------- */

export function readCookie(header, name = COOKIE) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

export function cookieHeader(value, { secure, maxAge }) {
  const bits = [
    `${COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`
  ];
  if (secure) bits.push('Secure');
  return bits.join('; ');
}

export const clearCookie = secure =>
  cookieHeader('', { secure, maxAge: 0 });

/* -------------------------------------------------------------------------
   lockout — five wrong guesses buys a fifteen minute wait
   ---------------------------------------------------------------------- */

export const MAX_TRIES = 5;
export const LOCK_MINUTES = 15;

export function lockState(record, now = Date.now()) {
  if (!record) return { locked: false, tries: 0, until: 0 };
  if (record.until && record.until > now) {
    return { locked: true, tries: record.tries, until: record.until };
  }
  if (record.until && record.until <= now) return { locked: false, tries: 0, until: 0 };
  return { locked: false, tries: record.tries || 0, until: 0 };
}

export function nextLock(record, now = Date.now()) {
  const tries = (lockState(record, now).tries || 0) + 1;
  return tries >= MAX_TRIES
    ? { tries, until: now + LOCK_MINUTES * 60 * 1000 }
    : { tries, until: 0 };
}

export const minutesLeft = until => Math.max(1, Math.ceil((until - Date.now()) / 60000));
