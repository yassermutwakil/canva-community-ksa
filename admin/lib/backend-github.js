/* ============================================================================
   backend-github.js — the portal's storage when the site lives on GitHub Pages.

   GitHub Pages only serves files, so there is no server to save to. Instead the
   portal runs its own rules (api.js) right here in the page, and this file is
   the "store" those rules write through: every save is a commit to the site's
   repository, and GitHub republishes the site about a minute later.

   Writing to the repository needs a GitHub token. It is never kept as readable
   text: at set-up it is locked with the passcode (AES-GCM, key stretched with
   PBKDF2) and only that locked box is committed, as admin/vault.json. Typing
   the passcode on any device opens the box for that browser tab.
   ========================================================================= */

import { handle } from './api.js';
import { checkKey, randomHex } from './auth.js';

export const REPO = { owner: 'yassermutwakil', name: 'canva-community-ksa', branch: 'main' };

const DATA_PATH = 'data/site-data.json';
const VAULT_PATH = 'admin/vault.json';
const UPLOAD_DIR = 'uploads';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
/* On a developer machine only, the GitHub address can be pointed at a stand-in. */
const API_ROOT = (LOCAL && safeGet(localStorage, 'cc-admin-api-root')) || 'https://api.github.com';
const REPO_API = `/repos/${REPO.owner}/${REPO.name}`;

const SESSION_KEY = 'cc-admin';
const LOCK_KEY = 'cc-admin-lock';
export const DRAFT_KEY = 'cc-admin-draft';

/* Stretching the passcode. The locked box is public, so this is what stands
   between a guesser and the token: it is slow on purpose. */
const KDF = { name: 'PBKDF2', hash: 'SHA-512', iterations: 1200000 };

function safeGet(box, key) { try { return box.getItem(key); } catch (_) { return null; } }
function safeSet(box, key, value) { try { box.setItem(key, value); } catch (_) {} }
function safeDel(box, key) { try { box.removeItem(key); } catch (_) {} }

/* ------------------------------------------------------------- bytes ----- */

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(text) {
  const s = atob(String(text || '').replace(/\s+/g, ''));
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

/* ------------------------------------------------------------- vault ----- */

async function stretch(passcode, salt, kdf) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: kdf.iterations, hash: kdf.hash },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

export async function lockToken(token, passcode) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await stretch(passcode, salt, KDF);
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token));
  return {
    v: 1, kdf: KDF.name, hash: KDF.hash, iterations: KDF.iterations,
    salt: toB64(salt), iv: toB64(iv), box: toB64(box),
    set: new Date().toISOString()
  };
}

/* Returns the token, or null when the passcode is wrong. */
export async function openVault(vault, passcode) {
  if (!vault || !vault.box) return null;
  try {
    const key = await stretch(passcode, fromB64(vault.salt), { hash: vault.hash || 'SHA-512', iterations: vault.iterations });
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(vault.iv) }, key, fromB64(vault.box));
    return dec.decode(plain);
  } catch (_) {
    return null;
  }
}

/* ------------------------------------------------------------ github ----- */

class Problem extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

async function gh(path, { method = 'GET', body, token } = {}) {
  let res;
  try {
    res = await fetch(API_ROOT + path, {
      method,
      cache: 'no-store',
      /* Only headers GitHub lets a web page send: its cross-origin rules do not
         allow X-GitHub-Api-Version, and sending it would block every call. */
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (_) {
    throw new Problem('Could not reach GitHub. Check the internet connection and try again.', 503);
  }
  return res;
}

const contentUrl = (path, ref) =>
  `${REPO_API}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref || REPO.branch)}`;

/* A file from the repository: { text, sha }, or null when it is not there. */
async function readFile(path, token, ref) {
  const res = await gh(contentUrl(path, ref), { token });
  if (res.status === 404) return null;
  if (res.status === 401) throw new Problem('expired', 401);
  if (!res.ok) throw new Problem(`GitHub answered ${res.status} while reading ${path}.`);
  const j = await res.json();
  return { text: dec.decode(fromB64(j.content)), sha: j.sha };
}

/* Write a file as one commit. Tries once more if someone saved in between. */
async function writeFile(path, bytes, message, token, sha) {
  const put = knownSha => gh(`${REPO_API}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT', token,
    body: { message, content: toB64(bytes), branch: REPO.branch, ...(knownSha ? { sha: knownSha } : {}) }
  });

  let res = await put(sha);
  if (res.status === 409 || res.status === 422) {
    const now = await readFile(path, token);
    res = await put(now ? now.sha : undefined);
  }
  if (res.status === 401) throw new Problem('expired', 401);
  if (res.status === 403 || res.status === 404) {
    throw new Problem('GitHub refused the save: this token is not allowed to write to the website. It needs “Contents: Read and write” on the ' + REPO.name + ' repository.', 403);
  }
  if (!res.ok) throw new Problem(`GitHub answered ${res.status} while saving ${path}.`);
  const j = await res.json();
  return { sha: j.content && j.content.sha, commit: j.commit && j.commit.sha };
}

/* ----------------------------------------------------------- session ----- */

/* Signed in means: this tab holds the opened token. It lives in sessionStorage,
   so closing the tab signs out, and it is never written anywhere else. */
function session() {
  try { return JSON.parse(safeGet(sessionStorage, SESSION_KEY) || 'null'); } catch (_) { return null; }
}
function setSession(s) { safeSet(sessionStorage, SESSION_KEY, JSON.stringify(s)); }
function endSession() { safeDel(sessionStorage, SESSION_KEY); }

function needToken() {
  const s = session();
  if (!s || !s.gh) throw new Problem('Sign in first.', 401);
  return s.gh;
}

/* ------------------------------------------------------------- vault io -- */

let vaultSeen;            /* undefined = not looked yet, null = none */

async function loadVault(token) {
  /* the published copy first: no GitHub request needed to show the sign-in */
  if (!token) {
    try {
      const res = await fetch('vault.json?ts=' + Date.now(), { cache: 'no-store' });
      if (res.ok) return (vaultSeen = { vault: await res.json(), sha: null });
    } catch (_) {}
  }
  /* then the repository itself, which is ahead of the published copy for a
     minute after a change */
  try {
    const f = await readFile(VAULT_PATH, token);
    return (vaultSeen = f ? { vault: JSON.parse(f.text), sha: f.sha } : null);
  } catch (_) {
    return (vaultSeen = vaultSeen || null);
  }
}

/* --------------------------------------------------------------- store --- */

let dataSha = null;
let pendingToken = null;      /* opened by checkPresetKey, claimed by writeSession */
let nextLabel = 'save';
const fresh = new Map();      /* pictures uploaded in this tab: path -> object URL */

/* A picture uploaded a moment ago is not on the published site yet; show it
   from memory until it is. */
export const imageUrl = path => fresh.get(path) || ('../' + path);

function sliceSite(html) {
  const start = html.indexOf('const SITE = {');
  if (start < 0) return null;
  const open = html.indexOf('{', start);
  let depth = 0, inStr = null, escaped = false;
  for (let i = open; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return html.slice(open, i + 1); }
  }
  return null;
}

const store = {
  kind: 'github',
  secureCookies: true,
  get allowSetup() { return !vaultSeen; },
  get hasPresetKey() { return !!vaultSeen; },

  /* the passcode is never stored, not even scrambled: it either opens the
     vault or it does not */
  async readKey() { return null; },
  async writeKey() {},
  async checkPresetKey(key) {
    const v = vaultSeen || await loadVault();
    if (!v) return false;
    const token = await openVault(v.vault, key);
    if (!token) return false;
    pendingToken = token;
    return true;
  },

  async readLock() { try { return JSON.parse(safeGet(localStorage, LOCK_KEY) || 'null'); } catch (_) { return null; } },
  async writeLock(rec) { safeSet(localStorage, LOCK_KEY, JSON.stringify(rec)); },
  async clearLock() { safeDel(localStorage, LOCK_KEY); },

  async readSession(t) { const s = session(); return !!(s && s.sid === t && s.gh); },
  async writeSession(t) {
    const s = session() || {};
    setSession({ sid: t, gh: pendingToken || s.gh });
    pendingToken = null;
  },
  async deleteSession() { endSession(); },

  async readData() {
    const f = await readFile(DATA_PATH, needToken());
    if (!f) { dataSha = null; return { version: 2, events: [] }; }
    dataSha = f.sha;
    return JSON.parse(f.text);
  },
  async writeData(doc) {
    const message = nextLabel === 'before-undo' ? 'Admin: go back to an earlier version' : 'Admin: save changes';
    nextLabel = 'save';
    const r = await writeFile(DATA_PATH, enc.encode(JSON.stringify(doc, null, 2) + '\n'), message, needToken(), dataSha);
    dataSha = r.sha || null;
  },

  /* git keeps every version already, so there is nothing to copy */
  async saveBackup(label) { nextLabel = label || 'save'; return dataSha || 'current'; },
  async listBackups() {
    const res = await gh(`${REPO_API}/commits?path=${encodeURIComponent(DATA_PATH)}&sha=${encodeURIComponent(REPO.branch)}&per_page=30`, { token: needToken() });
    if (res.status === 401) throw new Problem('expired', 401);
    if (!res.ok) return [];
    const list = await res.json();
    /* the newest one is what is live now, so it is not something to go back to */
    return list.slice(1).map(c => ({
      id: c.sha,
      at: c.commit && c.commit.committer && c.commit.committer.date,
      label: String((c.commit && c.commit.message) || '').split('\n')[0].replace(/^Admin:\s*/, ''),
      events: null
    }));
  },
  async readBackup(id) {
    if (!/^[0-9a-f]{7,40}$/.test(id)) return null;
    const f = await readFile(DATA_PATH, needToken(), id);
    return f ? JSON.parse(f.text) : null;
  },

  async readSiteDefaults() {
    try {
      const res = await fetch('../index.html', { cache: 'no-store' });
      if (!res.ok) return null;
      const literal = sliceSite(await res.text());
      if (!literal) return null;
      /* the page's own built-in wording: plain data, read as the page reads it */
      return JSON.parse(JSON.stringify(new Function('return (' + literal + ');')()));
    } catch (_) { return null; }
  },

  async readDraft() { try { return JSON.parse(safeGet(localStorage, DRAFT_KEY) || 'null'); } catch (_) { return null; } },
  async writeDraft(_t, doc) { safeSet(localStorage, DRAFT_KEY, JSON.stringify(doc)); },
  async clearDraft() { safeDel(localStorage, DRAFT_KEY); },

  async listImages() {
    const res = await gh(`${REPO_API}/git/trees/${encodeURIComponent(REPO.branch)}?recursive=1`, { token: needToken() });
    if (res.status === 401) throw new Problem('expired', 401);
    if (!res.ok) return [];
    const { tree = [] } = await res.json();
    return tree
      .filter(n => n.type === 'blob' && /^(assets|uploads)\/.+\.(jpe?g|png|webp|gif)$/i.test(n.path))
      .map(n => ({ path: n.path, name: n.path.split('/').pop(), folder: n.path.split('/').slice(0, -1).join('/'), size: n.size || 0 }))
      .sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name) : (a.folder === UPLOAD_DIR ? -1 : b.folder === UPLOAD_DIR ? 1 : a.folder.localeCompare(b.folder))));
  },
  async saveImage(base, bytes, kind) {
    const path = `${UPLOAD_DIR}/${base}-${Date.now().toString(36)}.${kind.ext}`;
    await writeFile(path, new Uint8Array(bytes), 'Admin: add picture ' + path.split('/').pop(), needToken());
    try { fresh.set(path, URL.createObjectURL(new Blob([bytes], { type: kind.type }))); } catch (_) {}
    return { path, size: bytes.byteLength };
  }
};

/* ------------------------------------------------------ portal-facing ---- */

const reply = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8' }
});

/* What api.js is handed in place of a real network request. A page may not
   set a Cookie header on a Request, so this is a plain look-alike that carries
   the session id the same way a cookie would. */
function asRequest(path, { method = 'GET', body, raw } = {}) {
  const s = session();
  const cookie = s && s.sid ? 'cc_admin=' + s.sid : '';
  return {
    method,
    url: location.origin + '/admin/api' + path,
    headers: { get: name => (String(name).toLowerCase() === 'cookie' ? cookie : null) },
    text: async () => (raw || body == null ? '' : JSON.stringify(body)),
    arrayBuffer: async () => (raw && body ? (body.arrayBuffer ? body.arrayBuffer() : body) : new ArrayBuffer(0))
  };
}

/* First run, and "set up again": lock the token with the passcode and commit
   the locked box. Only someone holding a token that can write to the site can
   do this, which is the same person who could change the site anyway. */
async function setUp({ key, token }) {
  const bad = checkKey(key);
  if (bad) return reply({ error: bad }, 400);
  const t = String(token || '').trim();
  if (!t) return reply({ error: 'Paste the GitHub token first.' }, 400);

  const who = await gh(REPO_API, { token: t });
  if (who.status === 401) return reply({ error: 'GitHub did not accept that token. Copy it again — it starts with “github_pat_”.' }, 401);
  if (who.status === 404 || who.status === 403) {
    return reply({ error: 'That token cannot see the ' + REPO.name + ' repository. When you make it, choose “Only select repositories” and pick ' + REPO.name + '.' }, 403);
  }
  if (!who.ok) return reply({ error: `GitHub answered ${who.status}. Try again in a moment.` }, 502);

  const had = await readFile(VAULT_PATH, t);
  const vault = await lockToken(t, key);
  await writeFile(VAULT_PATH, enc.encode(JSON.stringify(vault, null, 2) + '\n'),
    had ? 'Admin: set up again' : 'Admin: set up the portal', t, had ? had.sha : undefined);

  vaultSeen = { vault, sha: null };
  setSession({ sid: randomHex(32), gh: t });
  safeDel(localStorage, LOCK_KEY);
  return reply({ ok: true });
}

/* Changing the passcode means locking the same token again with the new one. */
async function changeKey({ current, next }) {
  const token = needToken();
  const f = await readFile(VAULT_PATH, token);
  if (!f) return reply({ error: 'The portal has not been set up yet.' }, 409);
  const opened = await openVault(JSON.parse(f.text), String(current || ''));
  if (!opened) return reply({ error: 'That is not the passcode you use now.' }, 401);
  const bad = checkKey(next);
  if (bad) return reply({ error: bad }, 400);
  const vault = await lockToken(opened, next);
  await writeFile(VAULT_PATH, enc.encode(JSON.stringify(vault, null, 2) + '\n'), 'Admin: change the passcode', token, f.sha);
  vaultSeen = { vault, sha: null };
  return reply({ ok: true });
}

/* The one door admin.js knocks on. Same shape as fetch('/admin/api' + path). */
export async function callApi(path, opts = {}) {
  const route = path.split('?')[0];
  const method = opts.method || 'GET';
  try {
    if (route === '/state') {
      if (vaultSeen === undefined) await loadVault(session() && session().gh);
      const res = await handle(asRequest(path, opts), store, route);
      const state = await res.json();
      return reply({ ...state, needsToken: true, repo: REPO.owner + '/' + REPO.name });
    }
    if (route === '/setup' && method === 'POST') return await setUp(opts.body || {});
    if (route === '/key' && method === 'POST') return await changeKey(opts.body || {});
    return await handle(asRequest(path, opts), store, route);
  } catch (e) {
    if (e instanceof Problem && e.status === 401 && e.message === 'expired') {
      endSession();
      return reply({ error: 'GitHub no longer accepts the saved token (it expired or was deleted). Open the portal again and choose “Set up again”.' }, 401);
    }
    if (e instanceof Problem) return reply({ error: e.message }, e.status);
    return reply({ error: 'Something went wrong in the portal: ' + (e && e.message ? e.message : 'unknown') }, 500);
  }
}
