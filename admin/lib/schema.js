/* ============================================================================
   schema.js — the contract between the admin portal and the public site.

   index.html fetches data/site-data.json and renders it directly. If a field
   it relies on is missing or the wrong shape, the public page throws and the
   visitor sees a broken site. So every save goes through validate() here,
   on the server, before anything is written — the browser also runs it, but
   the browser is not what we trust.

   This file is plain ESM with no imports, so the local Node server and the
   Cloudflare Worker both load the exact same rules.
   ========================================================================= */

import { SECTIONS } from './content-spec.js';

/* The six agenda tags index.html knows (const TAGS). Anything else makes the
   public page throw on `TAGS[a[3]].c`, so an unknown tag is a hard error. */
export const AGENDA_TAGS = ['social', 'talk', 'workshop', 'lab', 'qa', 'gift'];

/* Fallback artwork kinds drawn in code by art(kind) in index.html. Only used
   when an event has no image, so a wrong value degrades, it does not throw. */
export const ART_KINDS = ['brand', 'business', 'campaign', 'tour', 'meetup'];

export const FORMATS = ['online', 'inperson'];

/* Saudi Arabia is the only timezone this site runs on. */
export const TZ_OFFSET = '+03:00';

const MAX_EVENTS = 60;
const MAX_LIST = 40;          /* learn / agenda rows per event */
const MAX_TEXT = 4000;        /* any single string */

/* -------------------------------------------------------------------------
   small helpers
   ---------------------------------------------------------------------- */

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v.trim() : '');
const clamp = s => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s);

/* A bilingual field: {en, ar}. Always returned in that shape so the public
   page's L() helper never sees a surprise. */
function pair(v) {
  if (typeof v === 'string') return { en: clamp(str(v)), ar: '' };
  if (!isObj(v)) return { en: '', ar: '' };
  return { en: clamp(str(v.en)), ar: clamp(str(v.ar)) };
}
const pairEmpty = p => !p.en && !p.ar;

/* Dates. The site writes ISO strings carrying the +03:00 offset. We accept
   either a full ISO string or the "2026-11-21T19:00" a datetime-local input
   produces, and always store the +03:00 form. */
export function toIso(v) {
  const s = str(v);
  if (!s) return '';
  const local = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (local) {
    const [, y, mo, d, h, mi, se] = local;
    return `${y}-${mo}-${d}T${h}:${mi}:${se || '00'}${TZ_OFFSET}`;
  }
  const full = s.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/);
  if (full) {
    /* Re-express whatever offset came in as Saudi time, so the stored string
       always reads the way the site expects. */
    const d = new Date(s);
    if (isNaN(d)) return null;
    const shifted = new Date(d.getTime() + 3 * 3600 * 1000);
    return shifted.toISOString().replace(/\.\d+Z$/, '') + TZ_OFFSET;
  }
  return null; /* null means "given, but not a date we can read" */
}

/* "19:00" or "" — the first cell of an agenda row. */
function toClock(v) {
  const s = str(v);
  if (!s) return '';
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return String(h).padStart(2, '0') + ':' + m[2];
}

export function slugify(v) {
  return str(v).toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/* Paths to images. Must stay relative to the site root — an absolute URL or a
   path that climbs out of the folder is refused. */
function cleanPath(v) {
  const s = str(v);
  if (!s) return '';
  if (/^(https?:)?\/\//i.test(s)) return null;
  if (s.includes('..') || s.startsWith('/') || s.startsWith('\\')) return null;
  if (!/^[\w./-]+$/.test(s)) return null;
  return s;
}

function cleanUrl(v) {
  const s = str(v);
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch (_) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return u.toString();
}

function cleanColor(v) {
  const s = str(v);
  if (!s) return '';
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : null;
}

/* -------------------------------------------------------------------------
   validate(input) -> { ok, errors[], data }

   errors are { path, message } so the admin can point at the exact field.
   data is the normalised document, safe to write to data/site-data.json.
   ---------------------------------------------------------------------- */

export function validate(input) {
  const errors = [];
  const err = (path, message) => errors.push({ path, message });

  if (!isObj(input)) {
    return { ok: false, errors: [{ path: '', message: 'The saved document is not an object.' }], data: null };
  }

  const rawEvents = Array.isArray(input.events) ? input.events : null;
  if (!rawEvents) {
    err('events', 'There is no list of events.');
    return { ok: false, errors, data: null };
  }
  if (!rawEvents.length) {
    /* The public page ignores an empty list and keeps its built-in copy, so an
       empty save would silently do nothing. Say so rather than pretend. */
    err('events', 'Keep at least one event. The site ignores an empty list and shows its built-in copy instead.');
  }
  if (rawEvents.length > MAX_EVENTS) {
    err('events', `That is more than ${MAX_EVENTS} events.`);
    return { ok: false, errors, data: null };
  }

  const seen = new Set();
  const events = rawEvents.map((raw, i) => {
    const at = f => `events[${i}].${f}`;
    const label = (isObj(raw) && str(raw.title)) || `Event ${i + 1}`;
    const e = {};

    if (!isObj(raw)) { err(`events[${i}]`, 'This event is not filled in.'); return null; }

    /* --- slug: the address of the event page, #event-<slug> --- */
    const slug = slugify(raw.slug || raw.title);
    if (!slug) err(at('slug'), `${label}: needs a short name for its web address.`);
    else if (seen.has(slug)) err(at('slug'), `${label}: the web address "${slug}" is already used by another event.`);
    seen.add(slug);
    e.slug = slug;

    /* --- artwork and colour --- */
    e.art = ART_KINDS.includes(str(raw.art)) ? str(raw.art) : 'meetup';
    const color = cleanColor(raw.color);
    if (color === null) err(at('color'), `${label}: the colour must look like #7b2ff2.`);
    e.color = color || '#8b3dff';

    /* --- format --- */
    const format = str(raw.format);
    if (!FORMATS.includes(format)) err(at('format'), `${label}: choose online or in person.`);
    e.format = FORMATS.includes(format) ? format : 'inperson';

    /* --- images --- */
    const img = cleanPath(raw.img);
    const imgWide = cleanPath(raw.imgWide);
    if (img === null) err(at('img'), `${label}: that image path is not inside this site.`);
    if (imgWide === null) err(at('imgWide'), `${label}: that wide image path is not inside this site.`);
    if (img) e.img = img;
    if (imgWide) e.imgWide = imgWide;

    /* --- title: a plain string on the public site, not bilingual --- */
    const title = clamp(str(raw.title));
    if (!title) err(at('title'), `Event ${i + 1}: needs a title.`);
    e.title = title;

    /* --- required bilingual fields --- */
    for (const f of ['type', 'venue', 'place', 'short', 'desc']) {
      const p = pair(raw[f]);
      if (!p.en) err(at(f), `${label}: ${FIELD_LABEL[f]} is required in English.`);
      if (!p.ar) err(at(f), `${label}: ${FIELD_LABEL[f]} is required in Arabic.`);
      e[f] = p;
    }

    /* --- optional bilingual fields: dropped when blank --- */
    for (const f of ['addr', 'note']) {
      const p = pair(raw[f]);
      if (!pairEmpty(p)) e[f] = p;
    }

    /* --- dates --- */
    const start = toIso(raw.start);
    const end = toIso(raw.end);
    if (start === null) err(at('start'), `${label}: the start date could not be read.`);
    if (end === null) err(at('end'), `${label}: the end date could not be read.`);
    if (start && end === '') err(at('end'), `${label}: it has a start time, so it needs an end time too.`);
    if (!start && end) err(at('start'), `${label}: it has an end time, so it needs a start time too.`);
    if (start && end && new Date(end) <= new Date(start)) {
      err(at('end'), `${label}: it ends before it starts.`);
    }
    e.start = start || '';
    e.end = end || '';
    /* A date-less event is shown as "Date to be announced". The site tests
       `e.start`, so the keys must simply be absent rather than empty. */
    if (!e.start) { delete e.start; delete e.end; }

    /* --- map and address --- */
    e.map = clamp(str(raw.map));

    /* --- learn: the "what you take away" cards --- */
    const learn = Array.isArray(raw.learn) ? raw.learn : [];
    if (!Array.isArray(raw.learn)) err(at('learn'), `${label}: the takeaways list is missing.`);
    if (learn.length > MAX_LIST) err(at('learn'), `${label}: that is too many takeaways.`);
    e.learn = learn.slice(0, MAX_LIST).map((l, j) => {
      const p = pair(l);
      if (!p.en) err(at(`learn[${j}]`), `${label}: takeaway ${j + 1} is empty in English.`);
      if (!p.ar) err(at(`learn[${j}]`), `${label}: takeaway ${j + 1} is empty in Arabic.`);
      return p;
    });
    if (!e.learn.length) err(at('learn'), `${label}: add at least one takeaway — the event page has a section for them.`);

    /* --- agenda: [time, title{en,ar}, detail{en,ar}, tag] --- */
    const agenda = Array.isArray(raw.agenda) ? raw.agenda : [];
    if (!Array.isArray(raw.agenda)) err(at('agenda'), `${label}: the programme is missing.`);
    if (agenda.length > MAX_LIST) err(at('agenda'), `${label}: that is too many programme rows.`);
    e.agenda = agenda.slice(0, MAX_LIST).map((row, j) => {
      const r = Array.isArray(row) ? row : [];
      const time = toClock(r[0]);
      if (time === null) err(at(`agenda[${j}].time`), `${label}: programme row ${j + 1} — write the time as 19:00, or leave it blank.`);
      const t = pair(r[1]);
      const d = pair(r[2]);
      if (!t.en) err(at(`agenda[${j}].title`), `${label}: programme row ${j + 1} has no English title.`);
      if (!t.ar) err(at(`agenda[${j}].title`), `${label}: programme row ${j + 1} has no Arabic title.`);
      const tag = str(r[3]);
      if (!AGENDA_TAGS.includes(tag)) {
        err(at(`agenda[${j}].tag`), `${label}: programme row ${j + 1} needs a kind (${AGENDA_TAGS.join(', ')}).`);
      }
      return [time || '', t, d, AGENDA_TAGS.includes(tag) ? tag : 'talk'];
    });

    /* --- registration link --- */
    const register = cleanUrl(raw.register);
    if (register === null) err(at('register'), `${label}: the registration link must be a full web address, like https://lu.ma/…`);
    e.register = register || '';

    /* --- the calendar button reads desc.en and venue.en --- */
    if (e.start && (!e.desc.en || !e.venue.en)) {
      err(at('desc'), `${label}: an event with a date needs its English description and venue — the "Add to calendar" button uses them.`);
    }

    return e;
  }).filter(Boolean);

  /* --- the rest of the page --- */
  const site = validateSite(input.site, errors);

  /* --- articles: nothing uses them yet. The key is carried through so the
     shape is already here when they are built. --- */
  const articles = Array.isArray(input.articles) ? input.articles : [];

  const data = {
    version: 2,
    updated: new Date().toISOString(),
    events,
    site,
    articles
  };

  return { ok: errors.length === 0, errors, data };
}

/* -------------------------------------------------------------------------
   The page content, checked against content-spec.mjs.

   Anything the portal does not send is simply left out, and index.html keeps
   its own baked-in copy for that key. So a partial "site" object is fine, and
   a missing one means "the page as it shipped".
   ---------------------------------------------------------------------- */

function validateSite(input, errors) {
  if (!isObj(input)) return undefined;
  const out = {};

  for (const section of SECTIONS) {
    const raw = input[section.key];
    if (raw === undefined || raw === null) continue;
    const at = section.key;
    const label = section.label;

    if (section.type === 'list') {
      if (!Array.isArray(raw)) { errors.push({ path: at, message: `${label}: should be a list.` }); continue; }
      const max = section.max || 40;
      if (raw.length > max) { errors.push({ path: at, message: `${label}: keep it to ${max} or fewer.` }); continue; }
      if (section.min && raw.length < section.min) {
        errors.push({ path: at, message: `${label}: keep at least ${section.min}.` });
      }
      out[section.key] = raw.map((item, i) =>
        fieldsOf(section.fields, item, `${at}[${i}]`, `${label} ${i + 1}`, errors));
    } else {
      out[section.key] = fieldsOf(section.fields, raw, at, label, errors);
    }
  }

  return Object.keys(out).length ? out : undefined;
}

function fieldsOf(fields, raw, at, label, errors) {
  const o = isObj(raw) ? raw : {};
  const out = {};
  for (const f of fields) {
    if (o[f.k] === undefined || o[f.k] === null) continue;
    const v = fieldValue(f, o[f.k], `${at}.${f.k}`, `${label} — ${f.label}`, errors);
    if (v !== undefined) out[f.k] = v;
  }
  return out;
}

function fieldValue(f, raw, at, label, errors) {
  const err = m => errors.push({ path: at, message: `${label}: ${m}` });

  switch (f.type) {
    case 'pair':
    case 'area': {
      const p = pair(raw);
      /* A blank pair means "leave the built-in wording alone", which is a
         legitimate thing to want, so it is dropped rather than refused. */
      return pairEmpty(p) ? undefined : p;
    }

    case 'text': {
      const s = clamp(str(raw));
      return s || undefined;
    }

    case 'url': {
      const u = cleanUrl(raw);
      if (u === null) { err('that is not a full web address.'); return undefined; }
      return u || undefined;
    }

    case 'image': {
      const p = cleanPath(raw);
      if (p === null) { err('that picture is not inside this site.'); return undefined; }
      return p || undefined;
    }

    case 'color': {
      const c = cleanColor(raw);
      if (c === null) { err('the colour must look like #8b3dff.'); return undefined; }
      return c || undefined;
    }

    case 'bool':
      return raw === true || raw === 'true' ? true : false;

    case 'pairList': {
      if (!Array.isArray(raw)) { err('should be a list.'); return undefined; }
      if (raw.length > (f.max || 20)) { err(`keep it to ${f.max || 20} or fewer.`); return undefined; }
      const list = raw.map(pair).filter(p => !pairEmpty(p));
      return list;
    }

    case 'group':
      return fieldsOf(f.fields, raw, at, label, errors);

    case 'list': {
      if (!Array.isArray(raw)) { err('should be a list.'); return undefined; }
      const max = f.max || 40;
      if (raw.length > max) { err(`keep it to ${max} or fewer.`); return undefined; }
      if (f.min && raw.length < f.min) err(`keep at least ${f.min}.`);
      return raw.map((item, i) => fieldsOf(f.fields, item, `${at}[${i}]`, `${label} ${i + 1}`, errors));
    }

    default:
      return undefined;
  }
}

const FIELD_LABEL = {
  type: 'the kind of event',
  venue: 'the venue',
  place: 'the place name',
  short: 'the one-line summary',
  desc: 'the description'
};

/* A last line of defence used by the server right before writing: re-read what
   we are about to save the way index.html reads it, and refuse anything that
   would throw in the browser. */
export function renderSafe(data) {
  const problems = [];
  if (!data || !Array.isArray(data.events) || !data.events.length) {
    problems.push('There are no events to show.');
    return problems;
  }
  data.events.forEach((e, i) => {
    const w = m => problems.push(`Event ${i + 1} (${e && e.title ? e.title : 'untitled'}): ${m}`);
    if (!e || typeof e !== 'object') return w('is not filled in.');
    if (typeof e.title !== 'string' || !e.title) w('has no title.');
    if (!e.slug) w('has no web address.');
    for (const f of ['type', 'venue', 'place', 'short', 'desc']) {
      if (!isObj(e[f]) || typeof e[f].en !== 'string') w(`has a broken "${f}" field.`);
    }
    if (!Array.isArray(e.learn)) w('has a broken takeaways list.');
    if (!Array.isArray(e.agenda)) w('has a broken programme.');
    else e.agenda.forEach((r, j) => {
      if (!Array.isArray(r) || r.length < 4) w(`programme row ${j + 1} is incomplete.`);
      else if (!AGENDA_TAGS.includes(r[3])) w(`programme row ${j + 1} has an unknown kind.`);
    });
    if (e.start && isNaN(new Date(e.start))) w('has a start date the browser cannot read.');
    if (e.end && isNaN(new Date(e.end))) w('has an end date the browser cannot read.');
  });
  return problems;
}
