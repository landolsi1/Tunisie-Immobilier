import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccountStore, sessionCookie } from './accounts.mjs';

const webRoot = resolve(fileURLToPath(new URL('../web/', import.meta.url)));
const accountsMode = process.env.WEB_ACCOUNTS === '1';
const smsSimulation = !accountsMode || process.env.SMS_SIMULATOR === '1';
const webOrigin = accountsMode ? new URL(process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3000') : null;
if (webOrigin && webOrigin.protocol !== 'https:' &&
  !(webOrigin.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(webOrigin.hostname))) {
  throw new Error('WEB_ORIGIN doit utiliser HTTPS hors de la boucle locale.');
}
const db = new DatabaseSync(process.env.DB_PATH ?? fileURLToPath(new URL('tunisie.sqlite', import.meta.url)));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS listings (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, listing_id TEXT NOT NULL, account TEXT NOT NULL, phone TEXT NOT NULL, version INTEGER NOT NULL, created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, closed TEXT);
  CREATE INDEX IF NOT EXISTS challenge_lookup ON challenges (listing_id, created);
  CREATE TABLE IF NOT EXISTS transitions (listing_id TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS listing_photos (listing_id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS deposit_events (
    listing_id TEXT NOT NULL, kind TEXT NOT NULL, occurred_at INTEGER NOT NULL,
    PRIMARY KEY (listing_id, kind)
  );
  CREATE INDEX IF NOT EXISTS deposit_event_cohort ON deposit_events (kind, occurred_at);
  CREATE TABLE IF NOT EXISTS measured_searches (
    id TEXT PRIMARY KEY, occurred_at INTEGER NOT NULL,
    empty INTEGER NOT NULL, opened INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS measured_search_period ON measured_searches (occurred_at);
  CREATE TABLE IF NOT EXISTS web_listing_views (event_id TEXT PRIMARY KEY, occurred_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS web_listing_view_period ON web_listing_views (occurred_at);
  CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS replays (account TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(account,key));
`);
const accounts = accountsMode ? createAccountStore(db) : null;
const now = () => new Date().toISOString();
const searchPlatforms = ['web','android','ios'];
const categories = ['land','agricultural_land','guesthouse'];
const communes = [
  { id: 'c_tunis', name: 'Tunis', governorate: 'Tunis', latitude: 36.8065, longitude: 10.1815 },
  { id: 'c_testour', name: 'Testour', governorate: 'Béja', latitude: 36.55, longitude: 9.44 },
  { id: 'c_hammamet', name: 'Hammamet', governorate: 'Nabeul', latitude: 36.4, longitude: 10.62 },
];
const users = {
  'dev-particulier': { id: 'particulier' },
  'dev-pro': { id: 'pro', org: 'org_demo' },
  'dev-admin': { id: 'admin', admin: true },
  'dev-revoque': { id: 'revoque' },
};
const smsCode = '123456';
const maxPhotoBytes = 2 * 1024 * 1024;
const proofDuration = 24 * 60 * 60 * 1000;
const save = (listing) => db.prepare('INSERT OR REPLACE INTO listings VALUES (?,?)').run(listing.id, JSON.stringify(listing));
const load = (id) => {
  const row = db.prepare('SELECT data FROM listings WHERE id=?').get(id);
  return row && JSON.parse(row.data);
};
const all = () => db.prepare('SELECT data FROM listings').all().map(row => JSON.parse(row.data));
function transaction(callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = callback();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec(error.persist ? 'COMMIT' : 'ROLLBACK');
    throw error;
  }
}
function emptyListing(id, owner, organizationId, category) {
  return { id, owner, organizationId, category, status: 'draft', title: '', description: '', priceMillimes: null, communeId: null, attributes: {}, phone: null, phoneVersion: 0, proofs: {}, submittedProof: null, version: 1, updatedAt: now(), submittedAt: null, publishedAt: null, lastRefusalReason: null };
}
transaction(() => {
  const columns = db.prepare('PRAGMA table_info(measured_searches)').all();
  if (!columns.some(column => column.name === 'platform')) {
    db.exec("ALTER TABLE measured_searches ADD COLUMN platform TEXT NOT NULL DEFAULT 'unknown'");
  }
  if (!columns.some(column => column.name === 'category')) {
    db.exec("ALTER TABLE measured_searches ADD COLUMN category TEXT NOT NULL DEFAULT 'unknown'");
  }
});
transaction(() => {
  if (accountsMode || !db.prepare('INSERT OR IGNORE INTO metadata VALUES (?)').run('fixtures-v1').changes) return;
  const fixtures = [
    ['l_terrain','land','Terrain à Tunis','c_tunis',180000000,{ areaM2: 540, usage: 'Résidentiel', buildability: 'yes' }],
    ['l_agricole','agricultural_land','Oliveraie à Testour','c_testour',125000000,{ areaM2: 15000, farmingType: 'Oliveraie', irrigation: 'unknown' }],
    ['l_hotes','guesthouse','Maison d’hôtes à Hammamet','c_hammamet',760000000,{ rooms: 6, guestCapacity: 14, amenities: ['Patio'] }],
  ];
  for (const [id,category,title,communeId,priceMillimes,attributes] of fixtures) {
    const verifiedAt = Date.now();
    save({ ...emptyListing(id, 'pro', 'org_demo', category), status: 'published', title, description: 'Annonce fictive de démonstration.', communeId, priceMillimes, attributes, phone: '+21600000000', phoneVersion: 1, proofs: { pro: verifiedAt }, submittedProof: { account: 'pro', version: 1, verifiedAt }, publishedAt: now(), submittedAt: now() });
  }
});
function fail(status, code, message, fields, headers, persist = false) {
  throw Object.assign(new Error(message ?? code), { status, code, fields, headers, persist });
}
function validate(field, message) { fail(422, 'VALIDATION_FAILED', 'Vérifiez les champs.', { [field]: message }); }
const etag = (l) => `"${l.version}"`;
const result = (value, status = 200, headers = {}) => ({ value, status, headers });
const privateResult = (l, user, status = 200, headers = {}) => result(detail(l, user), status, { ETag: etag(l), ...headers });
function proofValid(at) { return Number.isFinite(at) && Date.now() - at < proofDuration; }
function detail(l, user) {
  const commune = communes.find(item => item.id === l.communeId);
  const hasPhoto = db.prepare('SELECT 1 FROM listing_photos WHERE listing_id=?').get(l.id);
  const photoScope = user ? (user.admin ? 'admin/' : 'me/') : '';
  const photos = hasPhoto ? [`/v1/${photoScope}listings/${l.id}/photo`] : [];
  const publicInfo = { id: l.id, category: l.category, title: l.title, description: l.description, priceMillimes: l.priceMillimes, attributes: l.attributes, commune: commune ? { id: commune.id, name: commune.name, governorate: commune.governorate } : null, map: commune ? { precision: 'commune', latitude: commune.latitude, longitude: commune.longitude } : null, photos, publishedAt: l.publishedAt };
  if (!user) return publicInfo;
  const hasSubmittedProof = l.submittedProof?.version === l.phoneVersion;
  const verified = user.admin
    ? hasSubmittedProof && (l.status === 'published' || proofValid(l.submittedProof.verifiedAt))
    : proofValid(l.proofs[user.id]);
  return { ...publicInfo, communeId: l.communeId, status: l.status, organizationId: l.organizationId, submittedAt: l.submittedAt, updatedAt: l.updatedAt, phone: l.phone ? { masked: '+216 •• ••• ••' + l.phone.at(-1), verified } : null, lastRefusalReason: l.lastRefusalReason, returnReason: l.returnReason ?? null };
}
function touch(l) { l.version++; l.updatedAt = now(); save(l); }
function transition(l, status, actor, reason = null) {
  const oldStatus = l.status;
  l.status = status;
  l.publishedAt = status === 'published' ? now() : null;
  if (status === 'pending') l.submittedAt = now();
  l.lastRefusalReason = status === 'refused' ? reason : null;
  l.returnReason = status === 'draft' || status === 'withdrawn' ? reason : null;
  db.prepare('INSERT INTO transitions VALUES (?,?)').run(l.id, JSON.stringify({ actorId: actor, oldStatus, newStatus: status, reason, occurredAt: now() }));
}
function phone(input) {
  const normalized = typeof input === 'string' ? input.replace(/[\s()-]/g, '') : '';
  if (!/^\+216\d{8}$/.test(normalized)) validate('phone','TUNISIAN_PHONE_REQUIRED');
  return normalized;
}
const own = (l, u) => l.organizationId ? l.organizationId === u.org : l.owner === u.id;
function allowedFields(body, fields) {
  for (const key of Object.keys(body)) if (!fields.includes(key)) validate(key, 'UNKNOWN_FIELD');
}
const attributeNames = {
  land: ['areaM2','usage','buildability'],
  agricultural_land: ['areaM2','areaHectares','farmingType','irrigation'],
  guesthouse: ['rooms','guestCapacity','amenities'],
};
function attributes(category, value, complete = false) {
  if (!value || Array.isArray(value) || typeof value !== 'object') validate('attributes','OBJECT_REQUIRED');
  allowedFields(value, attributeNames[category]);
  const normalized = { ...value };
  if ('areaHectares' in value) {
    if ('areaM2' in value || !Number.isFinite(value.areaHectares) || value.areaHectares <= 0) validate('attributes.areaHectares','POSITIVE_VALUE_REQUIRED');
    normalized.areaM2 = value.areaHectares * 10000;
    delete normalized.areaHectares;
  }
  for (const key of attributeNames[category]) {
    if (key === 'areaHectares') continue;
    const field = 'attributes.' + key;
    if (!(key in normalized)) {
      if (complete) validate(field,'REQUIRED');
      continue;
    }
    const current = normalized[key];
    if (key === 'areaM2' && (!Number.isFinite(current) || current <= 0)) validate(field,'POSITIVE_VALUE_REQUIRED');
    if (['rooms','guestCapacity'].includes(key) && (!Number.isSafeInteger(current) || current <= 0)) validate(field,'POSITIVE_INTEGER_REQUIRED');
    if (['buildability','irrigation'].includes(key) && !['yes','no','unknown'].includes(current)) validate(field,'INVALID_ENUM');
    if (['usage','farmingType'].includes(key) && (typeof current !== 'string' || !current.trim())) validate(field,'REQUIRED');
    if (key === 'amenities' && (!Array.isArray(current) || current.some(item => typeof item !== 'string' || !item.trim()) || new Set(current).size !== current.length)) validate(field,'UNIQUE_STRING_ARRAY_REQUIRED');
  }
  return normalized;
}
function savePhoto(id, encoded) {
  if (encoded === null) {
    db.prepare('DELETE FROM listing_photos WHERE listing_id=?').run(id);
    return;
  }
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxPhotoBytes / 3) * 4) {
    validate('photo', 'PHOTO_INVALID');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxPhotoBytes || bytes.toString('base64') !== encoded) validate('photo', 'PHOTO_INVALID');
  const png = bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    && bytes.toString('ascii', 12, 16) === 'IHDR';
  const jpeg = bytes.length >= 5 && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    && bytes.subarray(-2).equals(Buffer.from('ffd9', 'hex'));
  if (!png && !jpeg) validate('photo', 'PHOTO_INVALID');
  db.prepare('INSERT OR REPLACE INTO listing_photos VALUES (?,?,?)').run(id, png ? 'image/png' : 'image/jpeg', bytes);
}
function getPhoto(id) {
  const photo = db.prepare('SELECT mime, bytes FROM listing_photos WHERE listing_id=?').get(id);
  if (!photo) fail(404, 'NOT_FOUND');
  return result(photo.bytes, 200, { 'Content-Type': photo.mime, 'X-Content-Type-Options': 'nosniff' });
}
function patch(l, body) {
  allowedFields(body, ['title','description','priceMillimes','communeId','category','attributes','photo']);
  if ('category' in body) {
    if (!categories.includes(body.category)) validate('category','INVALID_ENUM');
    if (body.category !== l.category) l.attributes = {};
    l.category = body.category;
  }
  for (const key of ['title','description']) if (key in body) {
    if (typeof body[key] !== 'string' || body[key].length > (key === 'title' ? 160 : 10000)) validate(key,'INVALID_TEXT');
    l[key] = body[key].trim();
  }
  if ('priceMillimes' in body) {
    if (!Number.isSafeInteger(body.priceMillimes) || body.priceMillimes <= 0) validate('priceMillimes','POSITIVE_INTEGER_REQUIRED');
    l.priceMillimes = body.priceMillimes;
  }
  if ('communeId' in body) {
    if (!communes.some(c => c.id === body.communeId)) validate('communeId','UNKNOWN_COMMUNE');
    l.communeId = body.communeId;
  }
  if ('attributes' in body) l.attributes = attributes(l.category, body.attributes);
  if ('photo' in body) savePhoto(l.id, body.photo);
}
function page(items, query) {
  const limit = Number(query.get('limit') ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) validate('limit','INVALID_LIMIT');
  const signature = JSON.stringify([...query].filter(([key]) => key !== 'cursor').sort());
  let offset = 0;
  if (query.has('cursor')) {
    try {
      const cursor = JSON.parse(Buffer.from(query.get('cursor'),'base64url'));
      if (cursor.signature !== signature || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0) throw new Error();
      offset = cursor.offset;
    } catch { validate('cursor','INVALID_CURSOR'); }
  }
  const end = offset + limit;
  return { items: items.slice(offset,end), nextCursor: end < items.length ? Buffer.from(JSON.stringify({ offset: end, signature })).toString('base64url') : null };
}
function search(query) {
  const sort = query.get('sort') ?? 'recent';
  if (!['recent','price_asc','price_desc'].includes(sort)) validate('sort','INVALID_ENUM');
  const category = query.get('category'), commune = query.get('communeId'), irrigation = query.get('irrigation');
  if (category && !categories.includes(category)) validate('category','INVALID_ENUM');
  if (irrigation && !['yes','no','unknown'].includes(irrigation)) validate('irrigation','INVALID_ENUM');
  const bounds = Object.fromEntries(['minPriceMillimes','maxPriceMillimes','minAreaM2','maxAreaM2','minGuestCapacity'].filter(k => query.has(k)).map(k => {
    const value = Number(query.get(k));
    if (!Number.isFinite(value) || value < 0) validate(k,'INVALID_NUMBER');
    return [k,value];
  }));
  const { minPriceMillimes, maxPriceMillimes, minAreaM2, maxAreaM2, minGuestCapacity } = bounds;
  const candidates = all().filter(l => l.status === 'published'
    && (!category || category === l.category)
    && (!commune || commune === l.communeId)
    && (!irrigation || irrigation === l.attributes.irrigation)
    && (minPriceMillimes === undefined || l.priceMillimes >= minPriceMillimes)
    && (maxPriceMillimes === undefined || l.priceMillimes <= maxPriceMillimes)
    && (minAreaM2 === undefined || l.attributes.areaM2 >= minAreaM2)
    && (maxAreaM2 === undefined || l.attributes.areaM2 <= maxAreaM2)
    && (minGuestCapacity === undefined || l.attributes.guestCapacity >= minGuestCapacity));
  candidates.sort((a,b) => (sort === 'recent' ? b.publishedAt.localeCompare(a.publishedAt) : (sort === 'price_asc' ? 1 : -1) * (a.priceMillimes - b.priceMillimes)) || b.id.localeCompare(a.id));
  return page(candidates.map(l => detail(l)),query);
}
function expirePending() {
  for (const l of all()) if (l.status === 'pending' && !proofValid(l.submittedProof?.verifiedAt)) {
    transition(l,'draft','system','SMS_PROOF_EXPIRED');
    touch(l);
  }
}
function recordDepositEvent(id, kind, time = Date.now()) {
  db.prepare('INSERT OR IGNORE INTO deposit_events VALUES (?,?,?)').run(id,kind,time);
}
function depositMetrics(start, end) {
  function cohort(initial, completion, window) {
    return db.prepare(`
      SELECT COUNT(*) AS eligible,
        COUNT(CASE WHEN done.occurred_at BETWEEN started.occurred_at AND started.occurred_at + ? THEN 1 END) AS completed
      FROM deposit_events started
      LEFT JOIN deposit_events done ON done.listing_id = started.listing_id AND done.kind = ?
      WHERE started.kind = ? AND started.occurred_at > ? AND started.occurred_at <= ?
    `).get(window,completion,initial,start-window,end-window);
  }
  const day = 86400000;
  return {
    drafts: cohort('draft','submitted',7*day),
    sms: cohort('sms_requested','sms_verified',day),
  };
}
function moderationMetrics(query) {
  const days = Number(query.get('days') ?? 7);
  const platform = query.get('platform');
  const category = query.get('category');
  if (category !== null && ![...categories,'unfiltered','unknown'].includes(category)) validate('category','INVALID_CATEGORY');
  if (platform !== null && ![...searchPlatforms,'unknown'].includes(platform)) validate('platform','INVALID_PLATFORM');
  if (![7,30].includes(days)) validate('days','INVALID_PERIOD');
  const end = Date.now();
  const start = end - days * 86400000;
  const submissions = new Map();
  const delays = [];
  let approved = 0;
  let refused = 0;
  for (const row of db.prepare('SELECT listing_id, data FROM transitions ORDER BY rowid').iterate()) {
    const { newStatus, oldStatus, occurredAt } = JSON.parse(row.data);
    const time = Date.parse(occurredAt);
    if (newStatus === 'pending') submissions.set(row.listing_id, time);
    if (oldStatus !== 'pending') continue;
    const submitted = submissions.get(row.listing_id);
    submissions.delete(row.listing_id);
    if (time < start || time > end) continue;
    if (newStatus === 'published') approved++;
    else if (newStatus === 'refused') refused++;
    else continue;
    if (Number.isFinite(submitted) && submitted <= time) delays.push(time - submitted);
  }
  delays.sort((a,b) => a - b);
  const middle = Math.floor(delays.length / 2);
  return {
    days, from: new Date(start).toISOString(), asOf: new Date(end).toISOString(),
    pending: all().filter(listing => listing.status === 'pending').length,
    approved, refused, delaySamples: delays.length,
    deposit: depositMetrics(start,end),
    webListingViews: db.prepare('SELECT COUNT(*) AS count FROM web_listing_views WHERE occurred_at > ? AND occurred_at <= ?')
      .get(start,end).count,
    search: db.prepare(`
      SELECT COUNT(*) AS searches, COALESCE(SUM(empty),0) AS withoutResults,
        COALESCE(SUM(opened),0) AS withDetail
      FROM measured_searches WHERE occurred_at > ? AND occurred_at <= ? AND (? IS NULL OR platform = ?)
        AND (? IS NULL OR category = ?)
    `).get(start,end,platform,platform,category,category),
    medianMs: delays.length ? (delays[middle] + delays[Math.floor((delays.length - 1) / 2)]) / 2 : null,
    p90Ms: delays.length ? delays[Math.ceil(delays.length * 0.9) - 1] : null,
  };
}
function moderationJournal(query) {
  const state = query.get('state');
  const limit = Number(query.get('limit') ?? 20);
  const before = Number(query.get('before') ?? Number.MAX_SAFE_INTEGER);
  if (state !== null && !['pending','published','refused','withdrawn','draft'].includes(state)) validate('state','INVALID_STATE');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) validate('limit','INVALID_LIMIT');
  if (!Number.isSafeInteger(before) || before < 1) validate('before','INVALID_CURSOR');
  const rows = db.prepare(`
    SELECT t.rowid AS sequence, t.listing_id, t.data, json_extract(l.data,'$.title') AS title
    FROM transitions t LEFT JOIN listings l ON l.id = t.listing_id
    WHERE t.rowid < ? AND (? IS NULL OR json_extract(t.data,'$.newStatus') = ?)
    ORDER BY t.rowid DESC LIMIT ?
  `).all(before,state,state,limit + 1);
  const items = rows.slice(0,limit).map(row => ({
    ...JSON.parse(row.data), listingId:row.listing_id, currentTitle:row.title ?? null,
  }));
  return {items,nextBefore:rows.length > limit ? rows[limit - 1].sequence : null};
}
function normalizeListingTitle(value) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
}
function operation(req, url, body) {
  const { method, headers } = req;
  const path = url.pathname.slice(4).replace(/\/$/, '').split('/');
  if (path.some(segment => !segment)) fail(404,'NOT_FOUND');
  const query = url.searchParams;
  if (accountsMode && !['GET','HEAD'].includes(method) && headers.origin !== webOrigin.origin) {
    fail(403,'ORIGIN_NOT_ALLOWED');
  }
  if (path[0] === 'auth' && path.length === 2) {
    if (method === 'GET' && path[1] === 'session') {
      const current = accounts?.user(headers);
      const account = current ? {email:current.email, admin:current.admin, organizationId:current.org} : null;
      return result({mode:accountsMode ? 'accounts' : 'demo',account,smsSimulation});
    }
    if (accountsMode && method === 'POST' && path[1] === 'login') {
      allowedFields(body,['email','password']);
      const login = accounts.login(body.email,body.password);
      if (login.limited) fail(429,'LOGIN_LIMIT','Trop de tentatives. Réessaie dans 15 minutes.',undefined,{'Retry-After':'900'},true);
      if (login.invalid) fail(401,'INVALID_LOGIN','Identifiants incorrects.',undefined,undefined,true);
      accounts.logout(headers);
      return result({signedIn:true},200,{'Set-Cookie':sessionCookie(login.token,webOrigin.protocol === 'https:')});
    }
    if (accountsMode && method === 'POST' && path[1] === 'logout') {
      accounts.logout(headers);
      return result({signedIn:false},200,{'Set-Cookie':sessionCookie('',webOrigin.protocol === 'https:')});
    }
    fail(404,'NOT_FOUND');
  }
  if (method === 'GET' && path[0] === 'communes' && path.length === 1) {
    const q = (query.get('q') ?? '').toLocaleLowerCase('fr');
    return result(page(communes.filter(c => c.name.toLocaleLowerCase('fr').includes(q)).map(({id,name,governorate}) => ({id,name,governorate})),query));
  }
  if (method === 'GET' && path[0] === 'listings') {
    const searchId = query.get('searchId') ?? '';
    const measured = /^[a-f0-9]{32}$/.test(searchId);
    if (path.length === 1) {
      const results = search(query);
      if (measured && !query.has('cursor')) {
        const time = Date.now();
        const source = query.get('platform');
        const platform = searchPlatforms.includes(source) ? source : 'unknown';
        const category = query.get('category') || 'unfiltered';
        db.prepare('DELETE FROM measured_searches WHERE occurred_at <= ?').run(time - 30 * 86400000);
        db.prepare('INSERT OR IGNORE INTO measured_searches (id, occurred_at, empty, platform, category) VALUES (?,?,?,?,?)')
          .run(searchId,time,Number(results.items.length === 0),platform,category);
      }
      return result(results);
    }
    const l = load(path[1]);
    if (l?.status === 'published') {
      if (path.length === 2) {
        const time = Date.now();
        const viewId = query.get('webViewId') ?? '';
        if (/^[a-f0-9]{32}$/.test(viewId)) {
          db.prepare('DELETE FROM web_listing_views WHERE occurred_at <= ?').run(time - 30 * 86400000);
          db.prepare('INSERT OR IGNORE INTO web_listing_views VALUES (?,?)').run(viewId,time);
        }
        if (measured) {
          db.prepare('UPDATE measured_searches SET opened=1 WHERE id=? AND empty=0 AND opened=0 AND occurred_at BETWEEN ? AND ?')
            .run(searchId,time - 30 * 60000,time);
        }
        return result(detail(l));
      }
      if (path.length === 3 && path[2] === 'photo') return getPhoto(l.id);
    }
    fail(404,'NOT_FOUND');
  }
  const [scope, collection, id, action, challengeId, suffix] = path;
  const metricsRoute = method === 'GET' && scope === 'admin' && collection === 'moderation-metrics' && path.length === 2;
  const journalRoute = method === 'GET' && scope === 'admin' && collection === 'moderation-journal' && path.length === 2;
  if (!metricsRoute && !journalRoute && (!['admin','me'].includes(scope) || collection !== 'listings')) fail(404,'NOT_FOUND');
  const token = headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  const identity = accountsMode ? accounts.user(headers) : token && Object.hasOwn(users,token) ? users[token] : null;
  if (!identity) fail(401,'UNAUTHENTICATED');
  if (scope === 'admin' && !identity.admin) fail(403,'FORBIDDEN');
  const user = scope === 'admin' ? identity : {...identity,admin:false};
  if (metricsRoute) return result(moderationMetrics(query));
  if (journalRoute) return result(moderationJournal(query));
  const l = id && load(id);
  if (id && (!l || (scope === 'me' && !own(l,user)))) fail(404,'NOT_FOUND');
  if (method === 'GET') {
    if (!id) {
      const org = query.get('organizationId');
      if (scope === 'me' && org && user.org !== org) fail(403,'FORBIDDEN');
      const status = query.get('status');
      const category = scope === 'admin' ? query.get('category') : null;
      const term = scope === 'admin' ? (query.get('q') ?? '').trim() : '';
      if (term.length > 160) validate('q','MAX_LENGTH_160');
      const normalizedTitle = normalizeListingTitle(term);
      const sort = scope === 'admin' ? query.get('sort') ?? 'oldest' : null;
      if (category !== null && !categories.includes(category)) validate('category','INVALID_CATEGORY');
      if (sort !== null && !['oldest','newest'].includes(sort)) validate('sort','INVALID_SORT');
      const rows = all().filter(item => (scope === 'admin' || (org ? item.organizationId === org : !item.organizationId && item.owner === user.id))
        && (!status || item.status === status) && (!category || item.category === category)
        && (!term || item.id === term.toLowerCase() || (normalizedTitle && normalizeListingTitle(item.title).includes(normalizedTitle))));
      if (scope === 'admin') {
        const direction = sort === 'newest' ? -1 : 1;
        rows.sort((a,b) => direction * ((a.submittedAt ?? '').localeCompare(b.submittedAt ?? '') || a.id.localeCompare(b.id)));
      } else {
        rows.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
      }
      return result(page(rows.map(item => detail(item,user)),query));
    }
    if (path.length === 3) return privateResult(l,user);
    if (action === 'photo' && path.length === 4) return getPhoto(l.id);
    if (action === 'transitions' && path.length === 4) {
      const rows = db.prepare('SELECT data FROM transitions WHERE listing_id=? ORDER BY rowid DESC').all(id);
      const history = page(rows,query);
      return result({...history, items:history.items.map(row => {
        const { actorId, ...entry } = JSON.parse(row.data);
        return scope === 'admin' ? {...entry, actorId} : entry;
      })});
    }
    fail(404,'NOT_FOUND');
  }
  const key = method === 'POST' && headers['idempotency-key'];
  const fingerprint = JSON.stringify([url.pathname,body]);
  if (key) {
    const previous = db.prepare('SELECT fingerprint,result FROM replays WHERE account=? AND key=?').get(user.id,key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) fail(409,'IDEMPOTENCY_CONFLICT');
      return JSON.parse(previous.result);
    }
  }
  if (l) {
    if (!headers['if-match']) fail(428,'VERSION_REQUIRED');
    if (headers['if-match'] !== etag(l)) fail(412,'STALE_VERSION');
  }
  let response;
  if (scope === 'me' && !id && method === 'POST') {
    allowedFields(body,['category','organizationId']);
    if (!categories.includes(body.category)) validate('category','INVALID_ENUM');
    if (body.organizationId != null && body.organizationId !== user.org) fail(403,'FORBIDDEN');
    const created = emptyListing(randomUUID(), user.id, body.organizationId ?? null, body.category);
    save(created);
    recordDepositEvent(created.id,'draft');
    response = privateResult(created,user,201,{ Location: '/v1/me/listings/' + created.id });
  } else if (l && scope === 'me' && !action && method === 'PATCH') {
    if (!['draft','refused','withdrawn'].includes(l.status)) fail(409,'INVALID_TRANSITION');
    patch(l,body);
    touch(l);
    response = privateResult(l,user);
  } else if (l && scope === 'me' && action === 'phone' && path.length === 4 && method === 'PUT') {
    allowedFields(body,['phone']);
    const normalized = phone(body.phone);
    if (normalized !== l.phone) {
      l.phone = normalized;
      l.phoneVersion++;
      l.proofs = {};
      l.submittedProof = null;
      if (['published','pending'].includes(l.status)) transition(l,'withdrawn',user.id,'PHONE_CHANGED');
      touch(l);
    }
    response = privateResult(l,user);
  } else if (l && scope === 'me' && action === 'sms-challenges' && method === 'POST') {
    if (!smsSimulation) fail(503,'SMS_SERVICE_UNAVAILABLE');
    if (!l.phone) fail(409,'PHONE_VERIFICATION_REQUIRED');
    const time = Date.now();
    if (path.length === 4) {
      allowedFields(body,[]);
      const recent = db.prepare('SELECT * FROM challenges WHERE created>? AND (listing_id=? OR account=? OR phone=?) ORDER BY created DESC').all(time-3600000,l.id,user.id,l.phone);
      const groups = [
        recent.filter(row => row.listing_id === l.id),
        recent.filter(row => row.account === user.id),
        recent.filter(row => row.phone === l.phone),
      ];
      const next = Math.max(0, ...groups.map(rows => Math.max((rows[0]?.created ?? 0)+60000,(rows[2]?.created ?? 0)+3600000)));
      if (next > time) fail(429,'SMS_RATE_LIMIT',undefined,undefined,{'Retry-After': String(Math.ceil((next-time)/1000))});
      const challenge = randomUUID();
      db.prepare("UPDATE challenges SET closed='superseded' WHERE listing_id=? AND closed IS NULL").run(l.id);
      db.prepare('INSERT INTO challenges (id,listing_id,account,phone,version,created) VALUES (?,?,?,?,?,?)').run(challenge,l.id,user.id,l.phone,l.phoneVersion,time);
      recordDepositEvent(l.id,'sms_requested',time);
      response = result({ challengeId: challenge, expiresAt: new Date(time+300000).toISOString(), resendAt: new Date(time+60000).toISOString(), maskedPhone: detail(l,user).phone.masked },202,{ ETag: etag(l) });
    } else if (path.length === 6 && suffix === 'verify') {
      allowedFields(body,['code']);
      const challenge = db.prepare('SELECT * FROM challenges WHERE id=? AND listing_id=? AND account=?').get(challengeId,id,user.id);
      if (!challenge) fail(404,'NOT_FOUND');
      if (challenge.version !== l.phoneVersion || challenge.closed === 'superseded') fail(409,'CHALLENGE_SUPERSEDED');
      if (challenge.closed === 'used') fail(409,'SMS_CODE_USED');
      if (time >= challenge.created+300000) fail(410,'SMS_CODE_EXPIRED');
      if (challenge.attempts >= 5) fail(429,'SMS_ATTEMPTS_EXHAUSTED');
      if (body.code !== smsCode) {
        db.prepare('UPDATE challenges SET attempts=attempts+1 WHERE id=?').run(challengeId);
        fail(422,'SMS_CODE_INVALID',undefined,undefined,undefined,true);
      }
      db.prepare("UPDATE challenges SET closed='used' WHERE id=?").run(challengeId);
      l.proofs[user.id] = time;
      recordDepositEvent(l.id,'sms_verified',time);
      touch(l);
      response = privateResult(l,user);
    } else fail(404,'NOT_FOUND');
  } else if (l && scope === 'me' && action === 'submit' && path.length === 4 && method === 'POST') {
    allowedFields(body,[]);
    if (!['draft','refused','withdrawn'].includes(l.status)) fail(409,'INVALID_TRANSITION');
    if (!l.phone || !proofValid(l.proofs[user.id])) fail(409,'PHONE_VERIFICATION_REQUIRED');
    for (const key of ['title','description','priceMillimes','communeId']) if (!l[key]) validate(key,'REQUIRED');
    attributes(l.category,l.attributes,true);
    l.submittedProof = { account: user.id, version: l.phoneVersion, verifiedAt: l.proofs[user.id] };
    transition(l,'pending',user.id);
    recordDepositEvent(l.id,'submitted');
    touch(l);
    response = privateResult(l,user);
  } else if (l && scope === 'me' && action === 'withdraw' && path.length === 4 && method === 'POST') {
    allowedFields(body,[]);
    if (!['pending','published'].includes(l.status)) fail(409,'INVALID_TRANSITION');
    transition(l,'withdrawn',user.id);
    touch(l);
    response = privateResult(l,user);
  } else if (l && scope === 'admin' && action === 'decisions' && path.length === 4 && method === 'POST') {
    allowedFields(body,['decision','reason']);
    const { decision, reason } = body;
    if (!['approve','refuse','withdraw'].includes(decision)) validate('decision','INVALID_ENUM');
    if (decision !== 'approve' && (typeof reason !== 'string' || !reason.trim())) validate('reason','REQUIRED');
    if (decision !== 'approve' && reason.trim().length > 500) validate('reason','MAX_LENGTH_500');
    if (decision === 'withdraw' ? l.status !== 'published' : l.status !== 'pending') fail(409,'INVALID_TRANSITION');
    if (decision === 'approve' && (l.submittedProof?.version !== l.phoneVersion || !proofValid(l.submittedProof?.verifiedAt))) fail(409,'PHONE_VERIFICATION_REQUIRED');
    transition(l,{approve:'published',refuse:'refused',withdraw:'withdrawn'}[decision],user.id,decision === 'approve' ? null : reason.trim());
    touch(l);
    response = privateResult(l,user);
  } else fail(404,'NOT_FOUND');
  if (key) db.prepare('INSERT INTO replays VALUES (?,?,?,?)').run(user.id,key,fingerprint,JSON.stringify(response));
  return response;
}
async function requestBody(req, url) {
  if (req.method === 'GET') return {};
  const bytes = [];
  const photoPatch = req.method === 'PATCH' && /^\/v1\/me\/listings\/[^/]+$/.test(url.pathname);
  const limit = 65536 + (photoPatch ? Math.ceil(maxPhotoBytes / 3) * 4 : 0);
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413,'PAYLOAD_TOO_LARGE');
    bytes.push(chunk);
  }
  if (!size) return {};
  let value;
  try { value = JSON.parse(Buffer.concat(bytes)); } catch { fail(400,'INVALID_JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400,'INVALID_JSON');
  return value;
}
const contentTypes = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2' };
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url,'http://localhost');
    if (url.pathname.startsWith('/v1/')) {
      const body = await requestBody(req, url);
      transaction(expirePending);
      const { value,status,headers } = transaction(() => operation(req,url,body));
      res.writeHead(status,{ 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...headers });
      res.end(value instanceof Uint8Array ? value : JSON.stringify(value));
      return;
    }
    if (!['GET','HEAD'].includes(req.method)) fail(404,'NOT_FOUND');
    const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    if (path.split('/').some(segment => segment.startsWith('.'))) fail(404,'NOT_FOUND');
    const file = resolve(webRoot,'.'+path);
    const type = contentTypes[extname(file)];
    if (!file.startsWith(webRoot+sep) || !type) fail(404,'NOT_FOUND');
    const physicalPath = await realpath(file).catch(() => fail(404,'NOT_FOUND'));
    if (!physicalPath.startsWith(webRoot+sep)) fail(404,'NOT_FOUND');
    const contents = await readFile(physicalPath).catch(() => fail(404,'NOT_FOUND'));
    res.writeHead(200,{ 'Content-Type':type, 'X-Content-Type-Options':'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : contents);
  } catch (error) {
    if (!error.status) console.error(error);
    res.writeHead(error.status ?? 500,{ 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...error.headers });
    res.end(JSON.stringify({ error:{ code:error.code && error.status ? error.code : 'INTERNAL_ERROR', message:error.status ? error.message : 'Erreur interne.', fields:error.fields, requestId:randomUUID() } }));
  }
});
server.listen(Number(process.env.PORT ?? 3000),process.env.HOST ?? '127.0.0.1',() => {
  console.log('Listening on ' + server.address().port);
});
