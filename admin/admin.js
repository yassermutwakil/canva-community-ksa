/* ============================================================================
   admin.js — the portal.

   State lives in one object, S. Inputs write straight into it, so typing never
   re-renders and never steals the cursor. The same validate() the server runs
   also runs here, so problems show up while you type instead of on save.
   ========================================================================= */

import { validate, AGENDA_TAGS, ART_KINDS, slugify } from './lib/schema.js';
import { SECTIONS } from './lib/content-spec.js';
import { callApi, imageUrl } from './lib/backend-github.js';

const API = '/admin/api';

/* ------------------------------------------------------------------- dom -- */

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}
const $ = (sel, root = document) => root.querySelector(sel);
const svg = d => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

const I = {
  spark: svg('<path d="M12 3l2.1 5.4L19.5 10l-5.4 2.1L12 17.5l-2.1-5.4L4.5 10l5.4-1.6z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>'),
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>'),
  save: svg('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>'),
  back: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  key: svg('<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3M17 6l3 3M15 8l2 2"/>'),
  out: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>'),
  link: svg('<path d="M14 11a5 5 0 0 0-7.5-.5l-3 3A5 5 0 0 0 10.5 20l1.7-1.7"/><path d="M10 13a5 5 0 0 0 7.5.5l3-3A5 5 0 0 0 13.5 4l-1.7 1.7"/>'),
  more: svg('<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>'),
  grip: svg('<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>'),
  up: svg('<path d="M18 15l-6-6-6 6"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  img: svg('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'),
  moon: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  cal: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/>'),
  alert: svg('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6A2 2 0 0 0 22 18L13.7 3.9a2 2 0 0 0-3.4 0z"/>')
};

/* ---------------------------------------------------------------- toasts -- */

function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind, text: msg });
  $('#toasts').append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; }, kind === 'bad' ? 4600 : 2600);
  setTimeout(() => t.remove(), kind === 'bad' ? 5000 : 3000);
}

/* ------------------------------------------------------------------- api -- */

async function api(path, { method = 'GET', body, raw, headers } = {}) {
  /* On GitHub Pages there is no server: the same rules run here in the page
     and save by committing to the site's repository. */
  const res = await callApi(path, { method, body, raw, headers });
  let data = {};
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const e = new Error(data.error || `Something went wrong (${res.status}).`);
    e.errors = data.errors || [];
    e.status = res.status;
    throw e;
  }
  return data;
}

/* ===========================================================================
   Sign in / first run
   ======================================================================== */

function gate(state, again = false) {
  const first = again || (!state.hasKey && state.canSetKeyHere);
  const root = $('#root');
  root.innerHTML = '';

  const err = h('div', { class: 'note bad', hidden: true });
  const tok = first ? h('input', {
    type: 'password', id: 'tok', autocomplete: 'off', spellcheck: 'false',
    required: true, placeholder: 'github_pat_…'
  }) : null;
  const box = h('input', {
    type: 'password', id: 'key',
    autocomplete: first ? 'new-password' : 'current-password',
    required: true,
    placeholder: first ? 'Pick a passcode' : 'Your passcode'
  });
  const idle = first ? 'Set up the portal' : 'Sign in';
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, idle);

  const form = h('form', {
    onsubmit: async ev => {
      ev.preventDefault();
      err.hidden = true;
      btn.disabled = true;
      btn.textContent = first ? 'Setting up…' : 'Unlocking…';
      try {
        await api(first ? '/setup' : '/login', {
          method: 'POST',
          body: first ? { key: box.value, token: tok.value } : { key: box.value }
        });
        boot();
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        if (!first) { box.value = ''; box.focus(); }
      } finally {
        btn.disabled = false;
        btn.textContent = idle;
      }
    }
  },
    err,
    first ? h('div', { class: 'field' }, h('label', { for: 'tok' }, 'GitHub token'), tok) : null,
    h('div', { class: 'field' }, h('label', { for: 'key' }, first ? 'A passcode only you know' : 'Passcode'), box),
    btn
  );

  const steps = first ? h('ol', { class: 'lede', style: 'text-align:start;padding-inline-start:20px;margin:0 0 14px' },
    h('li', {}, 'Open ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener', style: 'color:var(--purple-ink);font-weight:700' }, 'GitHub’s new token page'), '.'),
    h('li', {}, 'Repository access: “Only select repositories”, then pick ', h('b', {}, (state.repo || '').split('/').pop() || 'the website repository'), '.'),
    h('li', {}, 'Permissions → Repository permissions → ', h('b', {}, 'Contents: Read and write'), '.'),
    h('li', {}, 'Press Generate token, copy it, and paste it below.')
  ) : null;

  root.append(h('div', { class: 'gate' },
    h('div', { class: 'gate-card' },
      h('div', { class: 'gate-mark', html: I.spark }),
      h('h1', {}, first ? (again ? 'Set up again' : 'Set up the portal') : 'Canva Community Saudi Arabia'),
      h('p', { class: 'lede' }, first
        ? 'One time only. The website lives on GitHub, so the portal needs a GitHub token to save your changes.'
        : 'Type your passcode to manage the website.'),
      steps,
      state.locked && !first ? h('div', { class: 'note warn' }, `Too many wrong tries. Try again in ${state.lockedMinutes} minutes.`) : null,
      form,
      first
        ? h('p', { class: 'foot' }, 'The token is locked with your passcode before it is saved, and only the locked copy is kept. A longer passcode is harder to guess.')
        : h('p', { class: 'foot' }, 'Forgot the passcode, or the token expired? ',
            h('a', { href: '#', style: 'color:var(--purple-ink);font-weight:700', onclick: ev => { ev.preventDefault(); gate(state, true); } }, 'Set up again'), '.')
    )
  ));
  setTimeout(() => (tok || box).focus(), 60);
}

/* ===========================================================================
   The portal
   ======================================================================== */

const S = {
  doc: { version: 2, updated: '', events: [], site: {}, articles: [] },
  saved: '',
  sel: 0,          /* which event */
  sec: 0,          /* which page section */
  mode: 'events',  /* 'events' or 'page' */
  problems: [],
  images: [],
  theme: localStorage.getItem('cc-admin-theme') || ''
};

const EMPTY_PAIR = () => ({ en: '', ar: '' });
const clone = v => JSON.parse(JSON.stringify(v));
const snapshot = () => JSON.stringify({ events: S.doc.events, site: S.doc.site });
const dirty = () => snapshot() !== S.saved;
const cur = () => S.doc.events[S.sel];

const TAG_LABEL = {
  social: 'Social · تعارف', talk: 'Talk · حديث', workshop: 'Hands-on · تطبيق',
  lab: 'Lab · مختبر', qa: 'Q&A · أسئلة', gift: 'Gifts · هدايا'
};
const ART_LABEL = { brand: 'Branding', business: 'Business', campaign: 'Campaign', tour: 'World tour', meetup: 'Meetup' };
const SWATCHES = ['#8b3dff', '#7b2ff2', '#6420ff', '#2f7cf6', '#00c4cc', '#d946d0', '#ff3b4b', '#f46a1f', '#ffc93c'];

function newEvent() {
  return {
    slug: '', art: 'meetup', color: '#8b3dff', format: 'inperson',
    img: '', imgWide: '',
    title: '', type: { en: 'Meetup', ar: 'لقاء حضوري' },
    start: '', end: '',
    venue: EMPTY_PAIR(), place: EMPTY_PAIR(), addr: EMPTY_PAIR(), map: '', note: EMPTY_PAIR(),
    short: EMPTY_PAIR(), desc: EMPTY_PAIR(),
    learn: [EMPTY_PAIR()],
    agenda: [['', { en: 'Welcome and intro', ar: 'ترحيب وافتتاح' }, EMPTY_PAIR(), 'social']],
    register: ''
  };
}

/* Make sure every optional field exists as an object, so the editor can bind
   to it. validate() drops the blank ones again before saving. */
function hydrate(e) {
  const out = Object.assign(newEvent(), clone(e));
  for (const f of ['type', 'venue', 'place', 'addr', 'note', 'short', 'desc']) {
    if (!out[f] || typeof out[f] !== 'object') out[f] = EMPTY_PAIR();
    out[f] = { en: out[f].en || '', ar: out[f].ar || '' };
  }
  out.learn = (Array.isArray(e.learn) ? e.learn : []).map(l => ({ en: l?.en || '', ar: l?.ar || '' }));
  out.agenda = (Array.isArray(e.agenda) ? e.agenda : []).map(r => [
    r?.[0] || '',
    { en: r?.[1]?.en || '', ar: r?.[1]?.ar || '' },
    { en: r?.[2]?.en || '', ar: r?.[2]?.ar || '' },
    AGENDA_TAGS.includes(r?.[3]) ? r[3] : 'talk'
  ]);
  out.start = e.start || '';
  out.end = e.end || '';
  return out;
}

/* ------------------------------------------------------------ validation -- */

let checkTimer;
function recheck(now = false) {
  clearTimeout(checkTimer);
  const run = () => {
    const { errors } = validate(S.doc);
    S.problems = errors;
    paintProblems();
  };
  now ? run() : (checkTimer = setTimeout(run, 350));
}
const eventProblems = i => S.problems.filter(p => p.path.startsWith(`events[${i}]`));

function paintProblems() {
  if (S.mode === 'events') document.querySelectorAll('.ev').forEach((node, i) => {
    const bad = eventProblems(i).length;
    let dot = $('.warn-dot', node);
    if (bad && !dot) node.append(h('span', { class: 'warn-dot', title: `${bad} thing${bad > 1 ? 's' : ''} to fix` }));
    if (!bad && dot) dot.remove();
  });
  const bar = $('#saveMsg');
  if (bar) {
    const n = S.problems.length;
    bar.textContent = n
      ? `${n} thing${n > 1 ? 's' : ''} to fix before this can be saved`
      : (dirty() ? 'Ready to save' : 'Everything is saved');
    bar.style.color = n ? 'var(--bad)' : '';
  }
  const pill = $('#statePill');
  if (pill) {
    const d = dirty();
    pill.className = 'pill ' + (d ? 'dirty' : 'saved');
    pill.innerHTML = `<span class="dot"></span>${d ? 'Unsaved changes' : 'Saved'}`;
  }
  const sb = $('#btnSave');
  if (sb) sb.disabled = !dirty() || S.problems.length > 0;
}

const touch = () => { recheck(); };

/* ------------------------------------------------------------- shell ----- */

function renderApp() {
  applyTheme();
  const root = $('#root');
  root.innerHTML = '';

  const menu = h('div', { class: 'menu', hidden: true, id: 'menu' },
    h('a', { href: '/', target: '_blank', rel: 'noopener' }, h('span', { html: I.link }), 'Open the public site'),
    h('button', { onclick: () => { closeMenu(); openHistory(); } }, h('span', { html: I.back }), 'Earlier versions'),
    h('hr'),
    h('button', { onclick: () => { closeMenu(); toggleTheme(); } }, h('span', { html: I.moon }), 'Light / dark'),
    h('button', { onclick: () => { closeMenu(); openKey(); } }, h('span', { html: I.key }), 'Change the key'),
    h('hr'),
    h('button', {
      class: 'danger',
      onclick: async () => {
        closeMenu();
        if (dirty() && !confirm('You have changes that are not saved. Sign out anyway?')) return;
        await api('/logout', { method: 'POST' });
        boot();
      }
    }, h('span', { html: I.out }), 'Sign out')
  );

  const top = h('header', { class: 'top' },
    h('div', { class: 'brand' },
      h('div', { class: 'm', html: I.spark }),
      h('div', {}, h('b', {}, 'Canva Community Saudi Arabia'), h('small', {}, 'Events admin'))
    ),
    (() => {
      const seg = h('div', { class: 'seg', style: 'margin-inline-start:18px' });
      [['events', 'Events'], ['page', 'The page']].forEach(([v, l]) => {
        seg.append(h('button', {
          class: S.mode === v ? 'on' : '', type: 'button',
          onclick: () => {
            S.mode = v;
            [...seg.children].forEach(b => b.classList.toggle('on', b.textContent === l));
            renderRail(); renderEditor();
          }
        }, l));
      });
      return seg;
    })(),
    h('span', { class: 'spacer' }),
    h('span', { class: 'pill saved', id: 'statePill', html: '<span class="dot"></span>Saved' }),
    h('button', { class: 'btn btn-line btn-sm', onclick: () => openPreview() }, h('span', { html: I.eye }), 'Preview'),
    h('div', { class: 'menu-wrap' },
      h('button', { class: 'icbtn', 'aria-label': 'More', html: I.more, onclick: e => { e.stopPropagation(); menu.hidden = !menu.hidden; } }),
      menu
    )
  );
  document.addEventListener('click', closeMenu);

  const rail = h('aside', { class: 'rail', id: 'rail' });
  const editor = h('main', { class: 'editor', id: 'editor' });

  const savebar = h('div', { class: 'savebar' },
    h('span', { class: 'msg', id: 'saveMsg' }, 'Everything is saved'),
    h('span', { class: 'sp' },
      h('button', { class: 'btn btn-ghost btn-sm', onclick: revert }, 'Undo my changes'),
      h('button', { class: 'btn btn-line', onclick: () => openPreview() }, h('span', { html: I.eye }), 'Preview'),
      h('button', { class: 'btn btn-primary', id: 'btnSave', onclick: save, disabled: true }, h('span', { html: I.save }), 'Save to the website')
    )
  );

  root.append(h('div', { class: 'app' }, top, h('div', { class: 'cols' }, rail, editor), savebar));
  renderRail();
  renderEditor();
  recheck(true);
}

const closeMenu = () => { const m = $('#menu'); if (m) m.hidden = true; };

function applyTheme() {
  if (S.theme) document.documentElement.dataset.theme = S.theme;
  else delete document.documentElement.dataset.theme;
}
function toggleTheme() {
  const dark = S.theme ? S.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  S.theme = dark ? 'light' : 'dark';
  localStorage.setItem('cc-admin-theme', S.theme);
  applyTheme();
}

/* -------------------------------------------------------------- the rail -- */

function renderRail() {
  const rail = $('#rail');
  if (!rail) return;

  if (S.mode === 'page') {
    rail.innerHTML = '';
    rail.append(h('div', { class: 'rail-head' }, h('h2', {}, 'The page'), h('span', { class: 'n' }, String(SECTIONS.length))));
    const list = h('div', { class: 'ev-list' });
    SECTIONS.forEach((sec, i) => {
      list.append(h('div', {
        class: 'ev' + (i === S.sec ? ' on' : ''),
        onclick: () => { S.sec = i; renderRail(); renderEditor(); }
      },
        h('div', { class: 'i' },
          h('b', {}, sec.label),
          h('span', {}, sec.hint || '')
        )
      ));
    });
    rail.append(list);
    rail.append(h('p', { class: 'rail-note' },
      'These are the words and pictures on the public page, apart from the events. Anything you leave empty keeps what the page already says.'));
    paintProblems();
    return;
  }

  rail.innerHTML = '';
  rail.append(
    h('div', { class: 'rail-head' },
      h('h2', {}, 'Events'),
      h('span', { class: 'n' }, String(S.doc.events.length))
    )
  );

  const list = h('div', { class: 'ev-list' });
  S.doc.events.forEach((e, i) => list.append(evCard(e, i)));
  rail.append(list);

  rail.append(h('button', {
    class: 'btn btn-line btn-wide btn-add',
    onclick: () => {
      S.doc.events.push(newEvent());
      S.sel = S.doc.events.length - 1;
      renderRail(); renderEditor(); recheck(true);
      $('#editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, h('span', { html: I.plus }), 'Add an event'));

  rail.append(h('p', { class: 'rail-note' },
    'The website puts events with a date in date order by itself. Moving them here changes the order of events whose date is not set yet.'));

  paintProblems();
}

function evCard(e, i) {
  const when = e.start
    ? new Date(e.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' })
    : 'Date not set';
  const node = h('div', {
    class: 'ev' + (i === S.sel ? ' on' : ''),
    draggable: 'true',
    dataset: { i: String(i) },
    onclick: ev => { if (ev.target.closest('button')) return; select(i); }
  },
    h('span', { class: 'grip', html: I.grip, title: 'Drag to reorder' }),
    e.img
      ? h('img', { class: 'thumb', src: imageUrl(e.img), alt: '', onerror: ev => ev.target.remove() })
      : h('div', { class: 'thumb' }),
    h('div', { class: 'i' },
      h('b', {}, e.title || 'Untitled event'),
      h('span', {}, `${when} · ${e.format === 'online' ? 'Online' : 'In person'}`)
    ),
    h('div', { class: 'arrows' },
      h('button', { html: I.up, 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, -1) }),
      h('button', { html: I.down, 'aria-label': 'Move down', disabled: i === S.doc.events.length - 1, onclick: () => move(i, 1) })
    )
  );

  node.addEventListener('dragstart', ev => {
    ev.dataTransfer.setData('text/plain', String(i));
    ev.dataTransfer.effectAllowed = 'move';
    node.classList.add('drag');
  });
  node.addEventListener('dragend', () => node.classList.remove('drag'));
  node.addEventListener('dragover', ev => { ev.preventDefault(); node.classList.add('over'); });
  node.addEventListener('dragleave', () => node.classList.remove('over'));
  node.addEventListener('drop', ev => {
    ev.preventDefault();
    node.classList.remove('over');
    const from = Number(ev.dataTransfer.getData('text/plain'));
    if (Number.isInteger(from) && from !== i) reorder(from, i);
  });
  return node;
}

function select(i) {
  S.sel = i;
  renderRail();
  renderEditor();
}
function move(i, d) {
  const j = i + d;
  if (j < 0 || j >= S.doc.events.length) return;
  reorder(i, j);
}
function reorder(from, to) {
  const [e] = S.doc.events.splice(from, 1);
  S.doc.events.splice(to, 0, e);
  S.sel = to;
  renderRail(); renderEditor(); recheck(true);
}

/* ====================================================================
   Field builders
   ================================================================= */

function field(label, control, { help, required, id } = {}) {
  return h('div', { class: 'f' },
    h('label', { for: id }, label, required ? h('span', { class: 'req', title: 'Required' }, '•') : null),
    control,
    help ? h('p', { class: 'help' }, help) : null
  );
}

function text(obj, key, opts = {}) {
  const node = h(opts.area ? 'textarea' : 'input', {
    class: opts.area ? '' : 'inp',
    type: opts.type || 'text',
    id: opts.id,
    value: obj[key] ?? '',
    placeholder: opts.placeholder || '',
    dir: opts.rtl ? 'rtl' : null,
    lang: opts.rtl ? 'ar' : null,
    rows: opts.rows || null,
    style: opts.style || null,
    oninput: ev => {
      obj[key] = ev.target.value;
      if (opts.after) opts.after(ev.target.value);
      touch();
    }
  });
  if (opts.area) node.value = obj[key] ?? '';
  return node;
}

/* An English box and an Arabic box, side by side, the Arabic one right to left. */
function pairField(label, obj, { help, area = false, rows, phEn = '', phAr = '', required = false } = {}) {
  if (!obj || typeof obj !== 'object') obj = EMPTY_PAIR();
  const box = h('div', { class: 'pair' },
    h('div', { class: 'lang' },
      h('span', {}, h('i', {}, 'EN'), 'English'),
      text(obj, 'en', { area, rows, placeholder: phEn })
    ),
    h('div', { class: 'lang ar' },
      h('span', {}, h('i', {}, 'ع'), 'العربية'),
      text(obj, 'ar', { area, rows, rtl: true, placeholder: phAr })
    )
  );
  return h('div', { class: 'f' },
    h('label', {}, label, required ? h('span', { class: 'req', title: 'Required' }, '•') : null),
    help ? h('p', { class: 'help', style: 'margin:-2px 0 4px' }, help) : null,
    box
  );
}

/* Dates: a plain picker, understood as Saudi time. */
function dateField(label, e, key, help) {
  const toLocal = iso => {
    if (!iso) return '';
    const m = String(iso).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
    return m ? `${m[1]}T${m[2]}` : '';
  };
  const input = h('input', {
    class: 'inp', type: 'datetime-local', value: toLocal(e[key]),
    oninput: ev => {
      e[key] = ev.target.value ? ev.target.value + ':00+03:00' : '';
      renderRail();
      touch();
    }
  });
  return field(label, input, { help });
}

/* ====================================================================
   Page content — one editor, built from content-spec.mjs
   ================================================================= */

const EMPTY_FOR = f =>
  f.type === 'pair' || f.type === 'area' ? EMPTY_PAIR()
    : f.type === 'pairList' || f.type === 'list' ? []
      : f.type === 'bool' ? false
        : f.type === 'group' ? {}
          : '';

function blankItem(fields) {
  const o = {};
  for (const f of fields) o[f.k] = EMPTY_FOR(f);
  return o;
}

/* One field of the spec, bound straight into the live object. */
function specField(f, obj) {
  if (obj[f.k] === undefined || obj[f.k] === null) obj[f.k] = EMPTY_FOR(f);

  switch (f.type) {
    case 'pair':
      return pairField(f.label, obj[f.k], { help: f.help });

    case 'area':
      return pairField(f.label, obj[f.k], { help: f.help, area: true, rows: 3 });

    case 'text':
      return field(f.label, text(obj, f.k, { placeholder: f.placeholder || '' }), { help: f.help });

    case 'url':
      return field(f.label, text(obj, f.k, { placeholder: 'https://…' }), { help: f.help });

    case 'color': {
      const hex = h('input', {
        class: 'inp colour-in', value: obj[f.k] || '',
        oninput: ev => { obj[f.k] = ev.target.value.trim(); paint(); touch(); }
      });
      const row = h('div', { class: 'swatches' });
      const paint = () => [...row.children].forEach(b => b.classList.toggle('on', b.dataset.c === (obj[f.k] || '').toLowerCase()));
      SWATCHES.forEach(c => row.append(h('button', {
        class: 'sw', type: 'button', dataset: { c }, style: `background:${c}`, 'aria-label': c,
        onclick: () => { obj[f.k] = c; hex.value = c; paint(); touch(); }
      })));
      setTimeout(paint, 0);
      return h('div', { class: 'f' },
        h('label', {}, f.label),
        h('div', { style: 'display:flex;flex-direction:column;gap:9px' }, row, hex),
        f.help ? h('p', { class: 'help' }, f.help) : null
      );
    }

    case 'bool': {
      const box = h('input', {
        type: 'checkbox', checked: !!obj[f.k],
        onchange: ev => { obj[f.k] = ev.target.checked; touch(); }
      });
      return h('div', { class: 'f' },
        h('label', { style: 'display:flex;align-items:center;gap:9px;cursor:pointer' }, box, f.label),
        f.help ? h('p', { class: 'help' }, f.help) : null
      );
    }

    case 'image': {
      const prev = h('div', { class: 'img-prev', style: 'width:92px;height:92px' });
      const paint = () => {
        prev.innerHTML = '';
        if (obj[f.k]) prev.append(h('img', { src: imageUrl(obj[f.k]), alt: '', onerror: () => { prev.textContent = 'Not found'; } }));
        else prev.append(h('span', {}, 'None'));
      };
      paint();
      return h('div', { class: 'f' },
        h('label', {}, f.label),
        h('div', { class: 'img-pick' }, prev,
          h('div', { class: 'img-meta' },
            h('code', {}, obj[f.k] || '—'),
            h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
              h('button', {
                class: 'btn btn-line btn-sm',
                onclick: () => openImages(p => { obj[f.k] = p; paint(); touch(); })
              }, h('span', { html: I.img }), 'Choose or upload'),
              obj[f.k] ? h('button', {
                class: 'btn btn-ghost btn-sm',
                onclick: () => { obj[f.k] = ''; paint(); touch(); }
              }, 'Remove') : null
            )
          )
        ),
        f.help ? h('p', { class: 'help' }, f.help) : null
      );
    }

    case 'group':
      return h('div', { class: 'card', style: 'background:var(--sunk);margin:0' },
        h('h3', {}, f.label),
        h('div', { class: 'grid two' }, f.fields.map(sub => specField(sub, obj[f.k])))
      );

    case 'pairList': {
      const rows = h('div', { class: 'rows' });
      const paint = () => {
        rows.innerHTML = '';
        obj[f.k].forEach((item, i) => {
          rows.append(h('div', { class: 'row' },
            h('div', { class: 'row-top' },
              h('span', { class: 'n' }, String(i + 1)),
              h('span', { class: 'sp' },
                h('button', { class: 'icbtn', html: I.up, 'aria-label': 'Move up', disabled: i === 0, onclick: () => { swap(obj[f.k], i, i - 1); paint(); touch(); } }),
                h('button', { class: 'icbtn', html: I.down, 'aria-label': 'Move down', disabled: i === obj[f.k].length - 1, onclick: () => { swap(obj[f.k], i, i + 1); paint(); touch(); } }),
                h('button', { class: 'icbtn danger', html: I.trash, 'aria-label': 'Delete', onclick: () => { obj[f.k].splice(i, 1); paint(); touch(); } })
              )
            ),
            pairField('', item, {})
          ));
        });
        if (!obj[f.k].length) rows.append(h('p', { class: 'help' }, 'Nothing here yet.'));
      };
      paint();
      return h('div', { class: 'f' },
        h('label', {}, f.label),
        f.help ? h('p', { class: 'help', style: 'margin:-2px 0 6px' }, f.help) : null,
        rows,
        h('button', {
          class: 'addrow',
          onclick: () => { obj[f.k].push(EMPTY_PAIR()); paint(); touch(); }
        }, h('span', { html: I.plus }), 'Add a line')
      );
    }

    case 'list':
      return h('div', { class: 'f' },
        h('label', {}, f.label),
        listEditor(obj[f.k], f)
      );

    default:
      return h('div');
  }
}

/* A repeating block of fields: the galleries' photos, the Instagram posts,
   the speakers, the questions. */
function listEditor(arr, spec) {
  const rows = h('div', { class: 'rows' });

  const paint = () => {
    rows.innerHTML = '';
    arr.forEach((item, i) => {
      const node = h('div', { class: 'row', draggable: 'true' },
        h('div', { class: 'row-top' },
          h('span', { class: 'grip', html: I.grip, title: 'Drag to reorder' }),
          h('span', { class: 'n' }, String(i + 1)),
          h('b', { style: 'font-size:13px;color:var(--fg-soft)' }, spec.itemLabel || 'Item'),
          h('span', { class: 'sp' },
            h('button', { class: 'icbtn', html: I.up, 'aria-label': 'Move up', disabled: i === 0, onclick: () => { swap(arr, i, i - 1); paint(); touch(); } }),
            h('button', { class: 'icbtn', html: I.down, 'aria-label': 'Move down', disabled: i === arr.length - 1, onclick: () => { swap(arr, i, i + 1); paint(); touch(); } }),
            h('button', {
              class: 'icbtn danger', html: I.trash, 'aria-label': 'Delete',
              onclick: () => {
                if (spec.min && arr.length <= spec.min) return toast(`Keep at least ${spec.min}.`, 'bad');
                arr.splice(i, 1); paint(); touch();
              }
            })
          )
        ),
        h('div', { class: 'grid two' }, spec.fields.map(f => specField(f, item)))
      );

      node.addEventListener('dragstart', ev => {
        if (ev.target.closest('input,textarea,select,button')) { ev.preventDefault(); return; }
        ev.dataTransfer.setData('text/plain', String(i));
        node.classList.add('drag');
      });
      node.addEventListener('dragend', () => node.classList.remove('drag'));
      node.addEventListener('dragover', ev => { ev.preventDefault(); node.classList.add('over'); });
      node.addEventListener('dragleave', () => node.classList.remove('over'));
      node.addEventListener('drop', ev => {
        ev.preventDefault();
        node.classList.remove('over');
        const from = Number(ev.dataTransfer.getData('text/plain'));
        if (!Number.isInteger(from) || from === i) return;
        const [row] = arr.splice(from, 1);
        arr.splice(i, 0, row);
        paint(); touch();
      });

      rows.append(node);
    });
    if (!arr.length) rows.append(h('p', { class: 'help' }, 'Nothing here yet.'));
  };
  paint();

  return h('div', {}, rows, h('button', {
    class: 'addrow',
    onclick: () => {
      if (spec.max && arr.length >= spec.max) return toast(`That is the most you can have (${spec.max}).`, 'bad');
      arr.push(blankItem(spec.fields)); paint(); touch();
    }
  }, h('span', { html: I.plus }), `Add ${(spec.itemLabel || 'item').toLowerCase()}`));
}

function renderSection() {
  const box = $('#editor');
  const section = SECTIONS[S.sec];
  box.innerHTML = '';
  if (!section) return;

  if (!S.doc.site[section.key] || typeof S.doc.site[section.key] !== 'object') {
    S.doc.site[section.key] = section.type === 'list' ? [] : {};
  }
  const data = S.doc.site[section.key];

  box.append(
    h('div', { class: 'ed-head' },
      h('div', {},
        h('h1', {}, section.label),
        section.hint ? h('p', { class: 'sub', style: 'font-family:var(--f-en);color:var(--fg-mute)' }, section.hint) : null
      ),
      h('div', { class: 'acts' },
        h('button', { class: 'btn btn-line btn-sm', onclick: () => openPreview() }, h('span', { html: I.eye }), 'Preview the page')
      )
    ),
    section.type === 'list'
      ? h('section', { class: 'card' }, listEditor(data, section))
      : h('section', { class: 'card' }, h('div', { class: 'grid' }, section.fields.map(f => specField(f, data))))
  );
}

/* ====================================================================
   The editor
   ================================================================= */

function renderEditor() {
  const box = $('#editor');
  if (!box) return;
  if (S.mode === 'page') return renderSection();
  box.innerHTML = '';
  const e = cur();

  if (!e) {
    box.append(h('div', { class: 'empty-state' },
      h('div', { html: I.cal }),
      h('p', {}, 'No event is selected. Pick one on the left, or add a new one.')
    ));
    return;
  }

  box.append(
    h('div', { class: 'ed-head' },
      h('div', {},
        h('h1', {}, e.title || 'Untitled event'),
        h('p', { class: 'sub' }, `the site shows it at  #event-${e.slug || '…'}`)
      ),
      h('div', { class: 'acts' },
        h('button', { class: 'btn btn-line btn-sm', onclick: () => openPreview(e.slug) }, h('span', { html: I.eye }), 'Preview this one'),
        h('button', {
          class: 'btn btn-line btn-sm', onclick: () => {
            const copy = hydrate(clone(e));
            copy.slug = (copy.slug || 'event') + '-copy';
            copy.title = copy.title + ' (copy)';
            S.doc.events.splice(S.sel + 1, 0, copy);
            S.sel = S.sel + 1;
            renderRail(); renderEditor(); recheck(true);
            toast('Copied. Give it a new title and web address.');
          }
        }, h('span', { html: I.copy }), 'Duplicate'),
        h('button', {
          class: 'btn btn-danger btn-sm', onclick: () => {
            if (!confirm(`Delete “${e.title || 'this event'}”?\n\nIt disappears from the website the next time you save. The version before the save is always kept, so this can be undone.`)) return;
            S.doc.events.splice(S.sel, 1);
            S.sel = Math.max(0, S.sel - 1);
            renderRail(); renderEditor(); recheck(true);
          }
        }, h('span', { html: I.trash }), 'Delete')
      )
    ),
    cardBasics(e),
    cardWhen(e),
    cardWhere(e),
    cardWords(e),
    cardImages(e),
    cardLearn(e),
    cardAgenda(e)
  );
}

/* ------------------------------------------------------------- basics --- */

function cardBasics(e) {
  const slugInput = h('input', {
    class: 'inp', value: e.slug, style: 'font-family:var(--f-mono);font-size:13.5px',
    oninput: ev => { e.slug = slugify(ev.target.value); ev.target.value = e.slug; slugWarn(); touch(); }
  });
  const slugNote = h('p', { class: 'help', hidden: true, style: 'color:var(--warn);font-weight:600' },
    'Changing this changes the page address. Old links to this event stop working, and a speaker whose card is tied to the old address will not show on it.');
  const originalSlug = e.slug;
  const slugWarn = () => { slugNote.hidden = !originalSlug || e.slug === originalSlug; };

  return h('section', { class: 'card' },
    h('h3', {}, 'The basics'),
    h('div', { class: 'grid two' },
      field('Title', text(e, 'title', {
        placeholder: 'Branding for Elites',
        after: v => {
          if (!originalSlug && !e.slug) { e.slug = slugify(v); slugInput.value = e.slug; }
          $('.ed-head h1').textContent = v || 'Untitled event';
          $('.ed-head .sub').textContent = `the site shows it at  #event-${e.slug || '…'}`;
          renderRail();
        }
      }), { required: true, help: 'Shown exactly like this, in both languages. The site does not translate it.' }),
      h('div', { class: 'f' },
        h('label', {}, 'Web address', h('span', { class: 'req' }, '•')),
        slugInput,
        h('p', { class: 'help' }, 'Letters, numbers and dashes. The event lives at /#event-', h('b', {}, e.slug || '…')),
        slugNote
      )
    ),
    h('div', { class: 'grid two', style: 'margin-top:14px' },
      pairField('Kind of event', e.type, { phEn: 'Meetup', phAr: 'لقاء حضوري', required: true, help: 'The small label on the card — “Meetup”, “Online session”.' }),
      h('div', { class: 'f' },
        h('label', {}, 'Online or in person', h('span', { class: 'req' }, '•')),
        (() => {
          const seg = h('div', { class: 'seg' });
          [['inperson', 'In person'], ['online', 'Online']].forEach(([v, l]) => {
            seg.append(h('button', {
              class: e.format === v ? 'on' : '', type: 'button',
              onclick: () => {
                e.format = v;
                [...seg.children].forEach(b => b.classList.toggle('on', b.textContent === l));
                renderRail(); touch();
              }
            }, l));
          });
          return seg;
        })(),
        h('p', { class: 'help' }, 'In person events show a map button and the “arrive early” line.')
      )
    ),
    h('div', { class: 'grid two', style: 'margin-top:14px' },
      h('div', { class: 'f' },
        h('label', {}, 'Colour'),
        (() => {
          const hex = h('input', {
            class: 'inp colour-in', value: e.color,
            oninput: ev => { e.color = ev.target.value.trim(); paintSw(); touch(); }
          });
          const row = h('div', { class: 'swatches' });
          const paintSw = () => [...row.children].forEach(b => b.classList.toggle('on', b.dataset.c === (e.color || '').toLowerCase()));
          SWATCHES.forEach(c => row.append(h('button', {
            class: 'sw', type: 'button', dataset: { c }, style: `background:${c}`, 'aria-label': c,
            onclick: () => { e.color = c; hex.value = c; paintSw(); touch(); }
          })));
          setTimeout(paintSw, 0);
          return h('div', { style: 'display:flex;flex-direction:column;gap:9px' }, row, hex);
        })(),
        h('p', { class: 'help' }, 'The dot on the calendar for this event.')
      ),
      field('Registration link', text(e, 'register', { placeholder: 'https://lu.ma/…' }),
        { help: 'A full web address. Leave it empty and the button says “Registration opens soon”.' })
    )
  );
}

/* --------------------------------------------------------------- when --- */

function cardWhen(e) {
  const body = h('div', { class: 'grid two' });
  const fill = () => {
    body.innerHTML = '';
    if (e.start || e.end) {
      body.append(
        dateField('Starts', e, 'start', 'Saudi time.'),
        dateField('Ends', e, 'end', 'Must be after the start.')
      );
    }
  };
  fill();

  const toggle = h('button', {
    class: 'btn btn-line btn-sm', type: 'button',
    onclick: () => {
      if (e.start || e.end) { e.start = ''; e.end = ''; }
      else {
        e.start = '2026-12-01T18:00:00+03:00';
        e.end = '2026-12-01T21:00:00+03:00';
      }
      fill(); renderRail(); touch();
      toggle.textContent = (e.start || e.end) ? 'No date yet' : 'Set a date';
    }
  }, (e.start || e.end) ? 'No date yet' : 'Set a date');

  return h('section', { class: 'card' },
    h('h3', {}, 'When', h('span', { style: 'margin-inline-start:auto' }, toggle)),
    h('p', { class: 'hint' }, 'With no date the event is listed under “Date to be announced”, with no countdown and no calendar button.'),
    body
  );
}

/* -------------------------------------------------------------- where --- */

function cardWhere(e) {
  return h('section', { class: 'card' },
    h('h3', {}, 'Where'),
    h('p', { class: 'hint' }, 'The short venue goes on the cards and in the facts strip; the place name is the heading on the venue block.'),
    h('div', { class: 'grid' },
      pairField('Venue, short', e.venue, { phEn: 'Wadi Jeddah Innovation Complex', phAr: 'مجمع وادي جدة للابتكار', required: true }),
      pairField('Place name', e.place, { phEn: 'White Spaces · Randa Tower branch', phAr: 'White Spaces · فرع برج رندة', required: true }),
      pairField('Street address', e.addr, { phEn: '7915 King Abdul Aziz Rd, Jeddah', phAr: '7915 طريق الملك عبدالعزيز، جدة', help: 'Optional. Printed under the place name.' }),
      field('What to search for in Maps', text(e, 'map', { placeholder: 'White Spaces Randa Tower, Jeddah' }),
        { help: 'Optional. Fills the “Open in Maps” button. Leave empty for an online session and the button disappears.' }),
      pairField('A line of advice', e.note, { phEn: 'Parking fills up — come a little early.', phAr: 'المواقف تمتلئ بسرعة، تعال بدري شوي.', help: 'Optional. Shown just above the map button.' })
    )
  );
}

/* -------------------------------------------------------------- words --- */

function cardWords(e) {
  return h('section', { class: 'card' },
    h('h3', {}, 'What it says'),
    h('div', { class: 'grid' },
      pairField('One line', e.short, {
        required: true, area: true, rows: 2,
        phEn: 'Learn what a brand really is…', phAr: 'افهم ايش هو البراند…',
        help: 'The sentence under the title on the event cards. Keep it to one line.'
      }),
      pairField('Description', e.desc, {
        required: true, area: true, rows: 4,
        phEn: 'For business owners, marketers and freelancers…', phAr: 'لأصحاب الأعمال والمسوّقين والمستقلين…',
        help: 'The paragraph at the top of the event page. The English one also goes into the calendar invite.'
      })
    )
  );
}

/* ------------------------------------------------------------- images --- */

function cardImages(e) {
  const mk = (key, wide) => {
    const prev = h('div', { class: 'img-prev' + (wide ? ' wide' : '') });
    const paint = () => {
      prev.innerHTML = '';
      if (e[key]) prev.append(h('img', { src: imageUrl(e[key]), alt: '', onerror: () => { prev.innerHTML = 'That image is not there'; } }));
      else prev.append(h('span', {}, wide ? 'No wide image — the tall one is used instead' : 'No image — the site draws its own artwork'));
    };
    paint();
    return h('div', { class: 'img-pick' },
      prev,
      h('div', { class: 'img-meta' },
        h('b', { style: 'font-size:13.5px' }, wide ? 'Wide image' : 'Main image'),
        h('code', {}, e[key] || '—'),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          h('button', {
            class: 'btn btn-line btn-sm', onclick: () => openImages(path => { e[key] = path; paint(); renderRail(); touch(); })
          }, h('span', { html: I.img }), 'Choose or upload'),
          e[key] ? h('button', { class: 'btn btn-ghost btn-sm', onclick: () => { e[key] = ''; paint(); renderRail(); touch(); } }, 'Remove') : null
        )
      )
    );
  };

  return h('section', { class: 'card' },
    h('h3', {}, 'Pictures'),
    h('p', { class: 'hint' }, 'The main image is the square poster on the cards. The wide one is used across the top of the event page; without it the main one is used there too.'),
    h('div', { class: 'grid two' }, mk('img', false), mk('imgWide', true)),
    h('div', { class: 'f', style: 'margin-top:16px;max-width:320px' },
      h('label', {}, 'If there is no picture, draw'),
      (() => {
        const sel = h('select', { onchange: ev => { e.art = ev.target.value; touch(); } });
        ART_KINDS.forEach(k => sel.append(h('option', { value: k, selected: e.art === k }, ART_LABEL[k] || k)));
        return sel;
      })(),
      h('p', { class: 'help' }, 'The site has its own drawn artwork as a fall-back.')
    )
  );
}

/* ----------------------------------------------------------- takeaways -- */

function cardLearn(e) {
  const rows = h('div', { class: 'rows' });
  const paint = () => {
    rows.innerHTML = '';
    e.learn.forEach((l, i) => {
      rows.append(h('div', { class: 'row' },
        h('div', { class: 'row-top' },
          h('span', { class: 'n' }, String(i + 1)),
          h('b', { style: 'font-size:13px;color:var(--fg-soft)' }, 'Takeaway'),
          h('span', { class: 'sp' },
            h('button', { class: 'icbtn', html: I.up, 'aria-label': 'Move up', disabled: i === 0, onclick: () => { swap(e.learn, i, i - 1); paint(); touch(); } }),
            h('button', { class: 'icbtn', html: I.down, 'aria-label': 'Move down', disabled: i === e.learn.length - 1, onclick: () => { swap(e.learn, i, i + 1); paint(); touch(); } }),
            h('button', { class: 'icbtn danger', html: I.trash, 'aria-label': 'Delete', onclick: () => { e.learn.splice(i, 1); paint(); touch(); } })
          )
        ),
        pairField('', l, { phEn: 'What they walk away with', phAr: 'ايش يطلع فيه الحاضر' })
      ));
    });
    if (!e.learn.length) rows.append(h('p', { class: 'help' }, 'Add at least one — the event page has a section for these.'));
  };
  paint();

  return h('section', { class: 'card' },
    h('h3', {}, 'What you take back to work'),
    h('p', { class: 'hint' }, 'The cards under “What you will leave with”. Three works well.'),
    rows,
    h('button', { class: 'addrow', onclick: () => { e.learn.push(EMPTY_PAIR()); paint(); touch(); } }, h('span', { html: I.plus }), 'Add a takeaway')
  );
}

const swap = (arr, a, b) => { const t = arr[a]; arr[a] = arr[b]; arr[b] = t; };

/* ------------------------------------------------------------- agenda --- */

function cardAgenda(e) {
  const rows = h('div', { class: 'rows' });

  const paint = () => {
    rows.innerHTML = '';
    e.agenda.forEach((r, i) => {
      const node = h('div', { class: 'row', draggable: 'true', dataset: { i: String(i) } },
        h('div', { class: 'row-top' },
          h('span', { class: 'grip', html: I.grip, title: 'Drag to reorder' }),
          h('span', { class: 'n' }, String(i + 1)),
          (() => {
            const sel = h('select', {
              style: 'max-width:190px;padding:5px 9px;font-size:13px;border-radius:9px;border:1.5px solid var(--line);background:var(--bg)',
              onchange: ev => { r[3] = ev.target.value; touch(); }
            });
            AGENDA_TAGS.forEach(t => sel.append(h('option', { value: t, selected: r[3] === t }, TAG_LABEL[t])));
            return sel;
          })(),
          h('span', { class: 'sp' },
            h('button', { class: 'icbtn', html: I.up, 'aria-label': 'Move up', disabled: i === 0, onclick: () => { swap(e.agenda, i, i - 1); paint(); touch(); } }),
            h('button', { class: 'icbtn', html: I.down, 'aria-label': 'Move down', disabled: i === e.agenda.length - 1, onclick: () => { swap(e.agenda, i, i + 1); paint(); touch(); } }),
            h('button', { class: 'icbtn danger', html: I.trash, 'aria-label': 'Delete', onclick: () => { e.agenda.splice(i, 1); paint(); touch(); } })
          )
        ),
        h('div', { class: 'mini' },
          (() => {
            const box = { v: r[0] };
            const inp = h('input', {
              class: 'inp', type: 'time', value: r[0],
              oninput: ev => { r[0] = ev.target.value; touch(); }
            });
            return h('div', { class: 'f' }, h('label', { style: 'font-size:12px' }, 'Time'), inp,
              h('p', { class: 'help' }, 'Optional'));
          })(),
          h('div', { style: 'display:flex;flex-direction:column;gap:10px' },
            pairField('Title', r[1], { phEn: 'Guest speaker', phAr: 'المتحدث الضيف' }),
            pairField('Detail', r[2], { phEn: '30 minutes with someone who has done it.', phAr: '30 دقيقة مع شخص خاض التجربة.' })
          )
        )
      );

      node.addEventListener('dragstart', ev => {
        if (ev.target.closest('input,textarea,select')) { ev.preventDefault(); return; }
        ev.dataTransfer.setData('text/plain', String(i));
        node.classList.add('drag');
      });
      node.addEventListener('dragend', () => node.classList.remove('drag'));
      node.addEventListener('dragover', ev => { ev.preventDefault(); node.classList.add('over'); });
      node.addEventListener('dragleave', () => node.classList.remove('over'));
      node.addEventListener('drop', ev => {
        ev.preventDefault();
        node.classList.remove('over');
        const from = Number(ev.dataTransfer.getData('text/plain'));
        if (!Number.isInteger(from) || from === i) return;
        const [row] = e.agenda.splice(from, 1);
        e.agenda.splice(i, 0, row);
        paint(); touch();
      });
      rows.append(node);
    });
    if (!e.agenda.length) rows.append(h('p', { class: 'help' }, 'No programme rows. The programme section is left out of the page.'));
  };
  paint();

  return h('section', { class: 'card' },
    h('h3', {}, 'The programme'),
    h('p', { class: 'hint' }, 'Rows with no time are numbered 01, 02, 03 on the site instead.'),
    rows,
    h('button', {
      class: 'addrow',
      onclick: () => { e.agenda.push(['', EMPTY_PAIR(), EMPTY_PAIR(), 'talk']); paint(); touch(); }
    }, h('span', { html: I.plus }), 'Add a row')
  );
}

/* ====================================================================
   Modals
   ================================================================= */

function modal(title, bodyNode, footNodes, { wide = false, flush = false } = {}) {
  const scrim = h('div', { class: 'scrim', onclick: ev => { if (ev.target === scrim) close(); } });
  const close = () => { scrim.remove(); document.removeEventListener('keydown', esc); };
  const esc = ev => { if (ev.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);

  scrim.append(h('div', { class: 'modal' + (wide ? ' wide' : '') },
    h('div', { class: 'modal-head' },
      h('h2', {}, title),
      h('span', { class: 'sp' }, h('button', { class: 'icbtn', html: I.x, 'aria-label': 'Close', onclick: close }))
    ),
    h('div', { class: 'modal-body' + (flush ? ' flush' : '') }, bodyNode),
    footNodes ? h('div', { class: 'modal-foot' }, footNodes) : null
  ));
  document.body.append(scrim);
  return close;
}

/* ------------------------------------------------------------ preview --- */

async function openPreview(slug) {
  const { errors } = validate(S.doc);
  if (errors.length) return showProblems(errors, 'These need fixing before the preview can be drawn');
  try {
    await api('/preview', { method: 'POST', body: S.doc });
  } catch (e) {
    return toast(e.message, 'bad');
  }
  const url = '../?cc-preview=1' + (slug ? '#event-' + slug : '');
  const frame = h('iframe', { src: url, title: 'Preview of the public site' });
  modal('Preview — how the website will look',
    frame,
    [
      h('span', { class: 'sp' }, 'This is the real site, drawn from your unsaved changes. Nothing is public yet.'),
      h('a', { class: 'btn btn-line btn-sm', href: url, target: '_blank', rel: 'noopener' }, h('span', { html: I.link }), 'Open in a tab')
    ],
    { wide: true, flush: true });
}

/* ------------------------------------------------------------ problems -- */

function showProblems(errors, title = 'A few things need fixing') {
  const list = h('ul', { class: 'probs' });
  errors.slice(0, 40).forEach(p => {
    const m = String(p.path || '').match(/^events\[(\d+)\]/);
    list.append(h('li', {},
      h('span', { html: I.alert, style: 'flex:none;margin-top:2px' }),
      h('span', {}, p.message),
      m ? h('button', { onclick: () => { close(); select(Number(m[1])); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, 'Go there') : null
    ));
  });
  const close = modal(title, list, [h('button', { class: 'btn btn-primary', onclick: () => close() }, 'Got it')]);
  return close;
}

/* ------------------------------------------------------------- images --- */

async function openImages(pick) {
  const gal = h('div', { class: 'gal' }, h('p', { class: 'help' }, 'Loading…'));
  const drop = h('div', { class: 'drop' }, 'Drop an image here, or ', h('label', { style: 'color:var(--purple-ink);font-weight:700;cursor:pointer' }, 'choose a file',
    h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', style: 'display:none', onchange: ev => up(ev.target.files[0]) })
  ), h('div', { style: 'font-size:12px;margin-top:5px' }, 'JPG, PNG, WEBP or GIF, up to 8 MB. Square works best for the main image.'));

  const close = modal('Pictures', h('div', {}, drop, gal));

  async function load(selected) {
    const { images } = await api('/images');
    S.images = images;
    gal.innerHTML = '';
    if (!images.length) gal.append(h('p', { class: 'help' }, 'No pictures yet. Upload one above.'));
    images.forEach(im => gal.append(h('button', {
      class: selected === im.path ? 'on' : '', title: im.path,
      onclick: () => { pick(im.path); close(); toast('Picture set.'); }
    },
      h('img', { src: imageUrl(im.path), alt: im.name, loading: 'lazy' }),
      h('small', {}, im.name)
    )));
  }

  async function up(file) {
    if (!file) return;
    drop.classList.add('on');
    drop.textContent = 'Uploading…';
    try {
      const r = await api('/upload?name=' + encodeURIComponent(file.name), {
        method: 'POST', raw: true, body: file, headers: { 'Content-Type': 'application/octet-stream' }
      });
      toast('Uploaded.');
      pick(r.path);
      close();
    } catch (e) {
      toast(e.message, 'bad');
      drop.classList.remove('on');
      drop.textContent = 'Drop an image here, or click to choose a file';
    }
  }

  drop.addEventListener('dragover', ev => { ev.preventDefault(); drop.classList.add('on'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('on'));
  drop.addEventListener('drop', ev => { ev.preventDefault(); up(ev.dataTransfer.files[0]); });

  load();
}

/* ------------------------------------------------------------ history --- */

async function openHistory() {
  const body = h('div', { class: 'hist' }, h('p', { class: 'help' }, 'Loading…'));
  const close = modal('Earlier versions', body);
  const { backups } = await api('/history');
  body.innerHTML = '';
  body.append(h('p', { class: 'help', style: 'margin-bottom:12px' },
    'A copy is kept every time you save. Going back to one replaces what is on the website now — and the version you are replacing is itself kept, so you can come forward again.'));
  if (!backups.length) body.append(h('p', { class: 'help' }, 'Nothing here yet. The first copy is made the first time you save.'));

  backups.forEach(b => {
    const when = b.at && !isNaN(new Date(b.at))
      ? new Date(b.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
      : b.id;
    body.append(h('div', { class: 'hrow' },
      h('div', {}, h('b', {}, when), h('small', {}, (b.events == null ? '' : `${b.events} event${b.events === 1 ? '' : 's'} · `) + String(b.label || '').replace(/-/g, ' '))),
      h('span', { class: 'sp' },
        h('button', {
          class: 'btn btn-line btn-sm',
          onclick: async () => {
            if (!confirm(`Put the website back to how it was on ${when}?\n\nWhat is on it now is kept too, so this can be undone.`)) return;
            try {
              await api('/restore', { method: 'POST', body: { id: b.id } });
              close();
              await loadData();
              toast('Done. The website goes back to that version in about a minute.', 'good');
            } catch (e) { toast(e.message, 'bad'); }
          }
        }, 'Go back to this')
      )
    ));
  });
}

/* ----------------------------------------------------------- password --- */

function openKey() {
  const cur = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password' });
  const a = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password' });
  const err = h('div', { class: 'note bad', hidden: true });

  const close = modal('Change the key',
    h('div', { class: 'grid' }, err,
      field('The key you use now', cur),
      field('The new key', a, { help: 'One word is fine.' })
    ),
    [
      h('button', { class: 'btn btn-ghost', onclick: () => close() }, 'Cancel'),
      h('button', {
        class: 'btn btn-primary', onclick: async () => {
          err.hidden = true;
          try {
            await api('/key', { method: 'POST', body: { current: cur.value, next: a.value } });
            close();
            toast('Key changed. Use the new one next time.', 'good');
          } catch (e) { err.textContent = e.message; err.hidden = false; }
        }
      }, 'Change it')
    ]);
}

/* ====================================================================
   Save / load
   ================================================================= */

/* Lay what was saved over the wording baked into index.html, so the editor
   always shows the whole page — the same merge the public page does. */
function mergeSite(defaults, saved) {
  const base = defaults ? clone(defaults) : {};
  if (!saved || typeof saved !== 'object') return base;
  const walk = (b, p) => {
    for (const key of Object.keys(p)) {
      const next = p[key];
      if (next === null || next === undefined) continue;
      if (Array.isArray(next)) { if (next.length) b[key] = next; }
      else if (typeof next === 'object') {
        if (b[key] && typeof b[key] === 'object' && !Array.isArray(b[key])) walk(b[key], next);
        else b[key] = next;
      } else if (next !== '') b[key] = next;
    }
    return b;
  };
  return walk(base, saved);
}

/* Give every field in the spec a value, so that simply opening a section does
   not count as a change. Without this the portal would say "unsaved changes"
   the moment you looked at it. */
function normaliseSite(site) {
  const fillFields = (fields, obj) => {
    for (const f of fields) {
      if (obj[f.k] === undefined || obj[f.k] === null) obj[f.k] = EMPTY_FOR(f);
      if (f.type === 'group') fillFields(f.fields, obj[f.k]);
      if (f.type === 'list' && Array.isArray(obj[f.k])) obj[f.k].forEach(item => fillFields(f.fields, item));
      if (f.type === 'pair' || f.type === 'area') {
        obj[f.k] = { en: obj[f.k].en || '', ar: obj[f.k].ar || '' };
      }
    }
  };

  for (const section of SECTIONS) {
    if (section.type === 'list') {
      if (!Array.isArray(site[section.key])) site[section.key] = [];
      site[section.key].forEach(item => fillFields(section.fields, item));
    } else {
      if (!site[section.key] || typeof site[section.key] !== 'object') site[section.key] = {};
      fillFields(section.fields, site[section.key]);
    }
  }
  return site;
}

async function loadData() {
  const doc = await api('/data');
  S.doc = {
    version: 2,
    updated: doc.updated || '',
    events: (doc.events || []).map(hydrate),
    site: normaliseSite(mergeSite(doc.siteDefaults, doc.site)),
    articles: doc.articles || []
  };
  S.saved = snapshot();
  S.sel = Math.min(S.sel, Math.max(0, S.doc.events.length - 1));
  renderApp();
}

async function save() {
  const { errors } = validate(S.doc);
  if (errors.length) return showProblems(errors);

  const btn = $('#btnSave');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const r = await api('/data', { method: 'POST', body: S.doc });
    S.saved = snapshot();
    paintProblems();
    toast('Saved. The website updates by itself in about a minute.', 'good');
  } catch (e) {
    if (e.errors && e.errors.length) showProblems(e.errors, e.message);
    else toast(e.message, 'bad');
  } finally {
    btn.innerHTML = '';
    btn.append(h('span', { html: I.save }), document.createTextNode('Save to the website'));
    paintProblems();
  }
}

async function revert() {
  if (!dirty()) return toast('There is nothing to undo.');
  if (!confirm('Throw away the changes you have made since the last save?')) return;
  await loadData();
  toast('Back to the saved version.');
}

window.addEventListener('beforeunload', ev => {
  if (dirty()) { ev.preventDefault(); ev.returnValue = ''; }
});

/* ====================================================================
   Boot
   ================================================================= */

async function boot() {
  applyTheme();
  let state;
  try {
    state = await api('/state');
  } catch (_) {
    $('#root').innerHTML = '<div class="gate"><div class="gate-card">'
      + '<h1>The portal could not start</h1>'
      + '<p class="lede">The website itself is fine. Check the internet connection, then reload this page.</p>'
      + '</div></div>';
    return;
  }
  if (!state.signedIn) return gate(state);
  await loadData();
}

boot();
