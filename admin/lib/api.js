/* ============================================================================
   api.mjs — everything the portal can do, in one place.

   It knows nothing about where things are kept. It is handed a `store`, and
   every route goes through that. Running the portal somewhere else later means
   writing one new store — not touching any of this.

   A store must provide:

     kind              'local' or the name of the host
     secureCookies     true when the portal is served over https
     allowSetup        true when the key may be chosen from the page itself
     readData()                     -> the events document
     writeData(doc)
     listBackups()                  -> [{ id, at, label, events }]
     readBackup(id)                 -> a document, or null
     saveBackup(label)              -> copies what is live now, returns its id
     readKey()  writeKey(record)    -> the scrambled key, or null
     checkPresetKey(key)            -> true when a key set outside the portal matches
     readLock() writeLock(rec) clearLock()
     readSession(token) writeSession(token, seconds) deleteSession(token)
     readDraft(token)  writeDraft(token, doc, seconds)  clearDraft(token)
     listImages()                   -> [{ path, name, folder, size }]
     saveImage(baseName, bytes, kind) -> { path, size }

   It takes a Request and returns a Response, so the local server and any host
   shell only have to pass those along.
   ========================================================================= */

import { validate, renderSafe } from './schema.js';
import {
  hashKey, verifyKey, checkKey, randomHex,
  readCookie, cookieHeader, clearCookie, SESSION_SECONDS,
  lockState, nextLock, minutesLeft, MAX_TRIES
} from './auth.js';

const MAX_UPLOAD = 8 * 1024 * 1024;
const MAX_SAVE = 4 * 1024 * 1024;
const DRAFT_SECONDS = 1800;

const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
});

/* The pictures the browser is allowed to send us, recognised by their first
   few bytes rather than by what the file is called. */
function imageKind(bytes) {
  const b = new Uint8Array(bytes);
  const ascii = (o, n) => String.fromCharCode(...b.slice(o, o + n));
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (b.length > 8 && b[0] === 0x89 && ascii(1, 3) === 'PNG') return { ext: 'png', type: 'image/png' };
  if (b.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  if (b.length > 6 && ascii(0, 4) === 'GIF8') return { ext: 'gif', type: 'image/gif' };
  return null;
}

export async function whoIsAsking(request, store) {
  const token = readCookie(request.headers.get('Cookie') || '');
  if (!token) return null;
  return (await store.readSession(token)) ? token : null;
}

/* Does this key let you in? A key set from inside the portal wins; otherwise
   one the host was given when it was set up. */
async function keyOpens(key, store) {
  const record = await store.readKey();
  if (record) return verifyKey(key, record);
  return store.checkPresetKey ? store.checkPresetKey(key) : false;
}

async function hasAnyKey(store) {
  if (await store.readKey()) return true;
  return store.checkPresetKey ? store.hasPresetKey === true : false;
}

/* -------------------------------------------------------------------------
   handle(request, store, path) -> Response
   `path` is the bit after /admin/api, e.g. "/data".
   ---------------------------------------------------------------------- */

export async function handle(request, store, path) {
  const method = request.method;
  const secure = !!store.secureCookies;
  const token = await whoIsAsking(request, store);

  const bodyJson = async (limit = MAX_SAVE) => {
    const text = await request.text();
    if (text.length > limit) throw new Error('too-large');
    return text ? JSON.parse(text) : {};
  };
  const sessionCookie = t => cookieHeader(t, { secure, maxAge: SESSION_SECONDS });

  async function signIn() {
    const t = randomHex(32);
    await store.writeSession(t, SESSION_SECONDS);
    return t;
  }

  /* --- is a key set, and am I already in? ----------------------------- */
  if (path === '/state' && method === 'GET') {
    const l = lockState(await store.readLock());
    return json({
      hasKey: await hasAnyKey(store),
      canSetKeyHere: !!store.allowSetup,
      signedIn: !!token,
      locked: l.locked,
      lockedMinutes: l.locked ? minutesLeft(l.until) : 0,
      triesLeft: Math.max(0, MAX_TRIES - (l.tries || 0)),
      where: store.kind
    });
  }

  /* --- first run: choose the key -------------------------------------- */
  if (path === '/setup' && method === 'POST') {
    if (!store.allowSetup) {
      return json({ error: store.setupMessage || 'The key for this copy is set outside the portal.' }, 403);
    }
    if (await hasAnyKey(store)) return json({ error: 'A key is already set.' }, 409);
    const { key } = await bodyJson(4096);
    const bad = checkKey(key);
    if (bad) return json({ error: bad }, 400);
    await store.writeKey(await hashKey(key));
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(await signIn()) });
  }

  /* --- sign in --------------------------------------------------------- */
  if (path === '/login' && method === 'POST') {
    const lockRec = await store.readLock();
    const l = lockState(lockRec);
    if (l.locked) return json({ error: `Too many tries. Try again in ${minutesLeft(l.until)} minutes.` }, 429);

    const { key } = await bodyJson(4096);
    if (await keyOpens(String(key || ''), store)) {
      await store.clearLock();
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(await signIn()) });
    }
    const next = nextLock(lockRec);
    await store.writeLock(next);
    const left = Math.max(0, MAX_TRIES - next.tries);
    return json({
      error: left ? `That is not the key. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many tries. Locked for 15 minutes.'
    }, 401);
  }

  if (path === '/logout' && method === 'POST') {
    if (token) await store.deleteSession(token);
    return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(secure) });
  }

  /* --- everything past here needs a session ---------------------------- */
  if (!token) return json({ error: 'Sign in first.' }, 401);

  if (path === '/key' && method === 'POST') {
    const { current, next } = await bodyJson(4096);
    if (!await keyOpens(String(current || ''), store)) return json({ error: 'That is not the key you use now.' }, 401);
    const bad = checkKey(next);
    if (bad) return json({ error: bad }, 400);
    await store.writeKey(await hashKey(next));
    return json({ ok: true });
  }

  /* The saved copy, plus the wording index.html falls back to. The portal
     lays one over the other so the editor always shows the whole page. */
  if (path === '/data' && method === 'GET') {
    const doc = await store.readData();
    const siteDefaults = store.readSiteDefaults ? await store.readSiteDefaults() : null;
    return json({ ...doc, siteDefaults });
  }

  /* --- save ------------------------------------------------------------ */
  if (path === '/data' && method === 'POST') {
    let incoming;
    try { incoming = await bodyJson(); }
    catch (_) { return json({ error: 'That save was too large or not readable.' }, 400); }

    const { ok, errors, data } = validate(incoming);
    if (!ok) return json({ error: 'Some fields need fixing before this can be saved.', errors }, 422);

    const unsafe = renderSafe(data);
    if (unsafe.length) {
      return json({ error: 'This would break the public page.', errors: unsafe.map(m => ({ path: '', message: m })) }, 422);
    }

    const backup = await store.saveBackup(incoming.label || 'save');
    await store.writeData(data);
    await store.clearDraft(token);
    return json({ ok: true, backup, updated: data.updated, events: data.events.length });
  }

  /* --- going back ------------------------------------------------------ */
  if (path === '/history' && method === 'GET') {
    return json({ backups: await store.listBackups() });
  }

  if (path === '/restore' && method === 'POST') {
    const { id } = await bodyJson(4096);
    if (!id || !/^[\w.:-]+$/.test(String(id))) return json({ error: 'Unknown version.' }, 400);
    const doc = await store.readBackup(String(id));
    if (!doc) return json({ error: 'That version is no longer here.' }, 404);
    const { ok, errors, data } = validate(doc);
    if (!ok) return json({ error: 'That saved version no longer passes the checks.', errors }, 422);
    await store.saveBackup('before-undo');
    await store.writeData(data);
    return json({ ok: true, events: data.events.length });
  }

  /* --- pictures -------------------------------------------------------- */
  if (path === '/images' && method === 'GET') {
    return json({ images: await store.listImages() });
  }

  if (path === '/upload' && method === 'POST') {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_UPLOAD) return json({ error: 'That image is bigger than 8 MB.' }, 413);
    const kind = imageKind(bytes);
    if (!kind) return json({ error: 'That file is not a JPG, PNG, WEBP or GIF image.' }, 400);

    const asked = new URL(request.url).searchParams.get('name') || 'image';
    const base = asked.toLowerCase()
      .replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';

    const saved = await store.saveImage(base, bytes, kind);
    return json({ ok: true, ...saved });
  }

  /* --- preview: hold a draft for the iframe to draw -------------------- */
  if (path === '/preview' && method === 'POST') {
    let incoming;
    try { incoming = await bodyJson(); }
    catch (_) { return json({ error: 'That draft was too large.' }, 400); }
    const { ok, errors, data } = validate(incoming);
    if (!ok) return json({ error: 'Fix these before previewing.', errors }, 422);
    await store.writeDraft(token, data, DRAFT_SECONDS);
    return json({ ok: true, url: '/preview/' });
  }

  return json({ error: 'No such action.' }, 404);
}

/* What the preview should draw: the unsaved draft if there is one, else what
   is live. Used by both shells. */
export async function previewData(store, token) {
  return (token && await store.readDraft(token)) || store.readData();
}
