import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAccountStore } from './accounts.mjs';

test('publication modérée, droits, audit, retrait et stockage durable', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'tunisie-integration-'));
  let child;
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  t.after(async () => { await stop(); await rm(folder, { recursive: true, force: true }); });
  async function start() {
    child = spawn(process.execPath, [fileURLToPath(new URL('./index.mjs', import.meta.url))], {
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DB_PATH: join(folder, 'test.sqlite') },
      stdio: ['ignore','pipe','inherit'],
    });
    const port = await new Promise((resolve, reject) => {
      child.stdout.once('data', data => resolve(String(data).match(/Listening on (\d+)/)?.[1]));
      child.once('error', reject);
      child.once('exit', code => reject(new Error('Serveur arrêté : ' + code)));
    });
    assert.ok(port);
    return 'http://127.0.0.1:' + port + '/v1';
  }
  const previousDb = new DatabaseSync(join(folder,'test.sqlite'));
  try {
    previousDb.exec(`CREATE TABLE measured_searches (
      id TEXT PRIMARY KEY, occurred_at INTEGER NOT NULL,
      empty INTEGER NOT NULL, opened INTEGER NOT NULL DEFAULT 0
    )`);
    previousDb.prepare('INSERT INTO measured_searches (id, occurred_at, empty) VALUES (?,?,?)')
      .run('c'.repeat(32),Date.now(),0);
  } finally {
    previousDb.close();
  }
  let api = await start();
  const home = new URL('/', api);
  for (const [path, contentType] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css']]) {
    const response = await fetch(new URL(path, home));
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), new RegExp('^' + contentType));
    const contents = await response.text();
    if (path === '/') assert.match(contents, /<title>Tunisie Immobilier<\/title>/);
  }
  async function call(path, status, { role, etag, body, method = body === undefined ? 'GET' : 'POST', key } = {}) {
    const headers = {};
    if (role) headers.Authorization = 'Bearer dev-' + role;
    if (etag) headers['If-Match'] = etag;
    if (key) headers['Idempotency-Key'] = key;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(api + path,{ method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status,status,method + ' ' + path + ' · ' + JSON.stringify(data));
    return { data, etag:response.headers.get('etag') };
  }
  const personal = { role:'particulier' }, admin = { role:'admin' };
  const metricsPath = '/admin/moderation-metrics';
  await call(metricsPath,401);
  await call(metricsPath,403,personal);
  const queuePath = '/admin/listings?status=published';
  await call(queuePath + '&category=invalid',422,admin);
  await call(queuePath + '&sort=invalid',422,admin);
  await call(queuePath + '&category=land&sort=newest',403,personal);
  const oldest = (await call(queuePath,200,admin)).data.items.map(item => item.id);
  const newest = (await call(queuePath + '&sort=newest',200,admin)).data.items.map(item => item.id);
  assert.equal(oldest.length,3);
  assert.deepEqual(newest,[...oldest].reverse());
  const filtered = await call(queuePath + '&category=land&sort=newest',200,admin);
  assert.deepEqual(filtered.data.items.map(item => item.id),['l_terrain']);
  const byId = await call('/admin/listings?q=L_TERRAIN',200,admin);
  assert.deepEqual(byId.data.items.map(item => item.id),['l_terrain']);
  const byTitle = await call(queuePath + '&category=guesthouse&q=' + encodeURIComponent('  HOTES  '),200,admin);
  assert.deepEqual(byTitle.data.items.map(item => item.id),['l_hotes']);
  assert.deepEqual((await call(queuePath + '&category=land&q=hotes',200,admin)).data.items,[]);
  await call(queuePath + '&q=' + 'a'.repeat(161),422,admin);
  await call(queuePath + '&q=hotes',403,personal);

  const pagedQueue = await call(queuePath + '&limit=1&sort=newest',200,admin);
  const cursor = encodeURIComponent(pagedQueue.data.nextCursor);
  await call(queuePath + '&limit=1&sort=oldest&cursor=' + cursor,422,admin);
  const nextQueue = await call(queuePath + '&limit=1&sort=newest&cursor=' + cursor,200,admin);
  assert.equal(nextQueue.data.items[0].id,newest[1]);

  await call(metricsPath + '?days=1',422,admin);
  await call(metricsPath + '?platform=desktop',422,admin);
  await call(metricsPath + '?category=apartment',422,admin);
  const emptyMetrics = (await call(metricsPath,200,admin)).data;
  assert.equal(emptyMetrics.approved,0);
  assert.equal(emptyMetrics.medianMs,null);
  assert.equal(emptyMetrics.webListingViews,0);
  const viewId = 'd'.repeat(32);
  await call('/listings/missing?webViewId=' + viewId,404);
  await call('/admin/listings/l_terrain?webViewId=' + viewId,200,admin);
  assert.equal((await call(metricsPath,200,admin)).data.webListingViews,0);
  await call('/listings/l_terrain?webViewId=' + viewId,200);
  await call('/listings/l_terrain?webViewId=' + viewId,200);
  await call('/listings/l_agricole?webViewId=invalid',200);
  const olderViewId = 'e'.repeat(32);
  await call('/listings/l_agricole?webViewId=' + olderViewId,200);
  const viewDb = new DatabaseSync(join(folder,'test.sqlite'));
  try {
    viewDb.prepare('UPDATE web_listing_views SET occurred_at=? WHERE event_id=?')
      .run(Date.now() - 8*86400000,olderViewId);
  } finally { viewDb.close(); }
  assert.equal((await call(metricsPath,200,admin)).data.webListingViews,1);
  assert.equal((await call(metricsPath + '?days=30&platform=ios&category=land',200,admin)).data.webListingViews,2);

  const measured = 'a'.repeat(32);
  const empty = 'b'.repeat(32);
  const search = await call('/listings?limit=1&platform=web&searchId=' + measured,200);
  const listingPath = '/listings/' + search.data.items[0].id;
  await call('/listings?limit=1&platform=web&searchId=' + measured,200);
  await call('/listings?limit=1&platform=web&searchId=' + measured + '&cursor=' + search.data.nextCursor,200);
  await call('/listings?minPriceMillimes=9999999999&platform=android&category=agricultural_land&searchId=' + empty,200);
  await call('/listings/missing?searchId=' + measured,404);
  assert.deepEqual((await call(metricsPath,200,admin)).data.search,{ searches:3, withoutResults:1, withDetail:0 });
  await call(listingPath + '?searchId=' + empty,200);
  await call(listingPath + '?searchId=' + measured,200);
  await call(listingPath + '?searchId=' + measured,200);
  assert.deepEqual((await call(metricsPath,200,admin)).data.search,{ searches:3, withoutResults:1, withDetail:1 });
  for (const [platform, expected] of Object.entries({
    web:{ searches:1, withoutResults:0, withDetail:1 },
    android:{ searches:1, withoutResults:1, withDetail:0 },
    ios:{ searches:0, withoutResults:0, withDetail:0 },
    unknown:{ searches:1, withoutResults:0, withDetail:0 },
  })) {
    assert.deepEqual((await call(metricsPath + '?platform=' + platform,200,admin)).data.search,expected);
  }
  for (const [filters, expected] of Object.entries({
    'category=agricultural_land':{ searches:1, withoutResults:1, withDetail:0 },
    'category=agricultural_land&platform=web':{ searches:0, withoutResults:0, withDetail:0 },
    'category=unfiltered&platform=web':{ searches:1, withoutResults:0, withDetail:1 },
    'category=unknown':{ searches:1, withoutResults:0, withDetail:0 },
  })) {
    assert.deepEqual((await call(metricsPath + '?' + filters,200,admin)).data.search,expected);
  }


  const draft = await call('/me/listings',201,{ ...personal, body:{ category:'agricultural_land' }, key:'draft-1' });
  assert.equal((await call('/me/listings',201,{ ...personal, body:{ category:'agricultural_land' }, key:'draft-1' })).data.id,draft.data.id);
  const own = '/me/listings/' + draft.data.id, publicPath = '/listings/' + draft.data.id, mod = '/admin/listings/' + draft.data.id;
  await call(own,404,{ role:'pro' });
  await call('/me/listings/l_terrain',404,{ role:'revoque' });
  await call('/me/listings/l_terrain',200,{ role:'pro' });
  await call('/me/listings/l_terrain/extra',404,{ role:'pro' });
  await call('/admin/listings/l_terrain/transitions/extra',404,admin);
  await call('/listings/l_terrain/extra',404);
  await call(mod,403,personal);
  await call(publicPath,404);
  await call(own + '/submit',409,{ ...personal, etag:draft.etag, body:{} });
  const details = await call(own,200,{ ...personal, etag:draft.etag, method:'PATCH', body:{ title:'Parcelle fictive', description:'Terrain de démo', communeId:'c_testour', priceMillimes:80000000, attributes:{ areaHectares:2, farmingType:'Oliveraie', irrigation:'yes' } } });
  assert.equal(details.data.attributes.areaM2,20000);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA1sAAAAASUVORK5CYII=';
  await call(own,422,{ ...personal, etag:details.etag, method:'PATCH', body:{ photo:'bm90IGFuIGltYWdl' } });
  const uploaded = await call(own,200,{ ...personal, etag:details.etag, method:'PATCH', body:{ photo:png } });
  async function checkPhoto(path, status, role) {
    const headers = role ? { Authorization:'Bearer dev-' + role } : {};
    const response = await fetch(api + path,{ headers });
    assert.equal(response.status,status,path);
    if (status === 200) {
      assert.equal(response.headers.get('content-type'),'image/png');
      assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'),png);
    } else await response.arrayBuffer();
  }
  assert.deepEqual(uploaded.data.photos,['/v1' + own + '/photo']);
  await checkPhoto(own + '/photo',200,'particulier');
  await checkPhoto(own + '/photo',404,'pro');
  await checkPhoto(publicPath + '/photo',404);
  const phone = await call(own + '/phone',200,{ ...personal, etag:uploaded.etag, method:'PUT', body:{ phone:'+21600000001' } });
  const code = await call(own + '/sms-challenges',202,{ ...personal, etag:phone.etag, body:{} });
  await call(own + '/sms-challenges',429,{ ...personal, etag:phone.etag, body:{} });
  const verify = own + '/sms-challenges/' + code.data.challengeId + '/verify';
  await call(verify,422,{ ...personal, etag:phone.etag, body:{ code:'000000' } });
  const confirmed = await call(verify,200,{ ...personal, etag:phone.etag, body:{ code:'123456' } });
  assert.equal(confirmed.data.phone.verified,true);
  await call(verify,409,{ ...personal, etag:confirmed.etag, body:{ code:'123456' } });
  const pending = await call(own + '/submit',200,{ ...personal, etag:confirmed.etag, body:{} });
  assert.equal(pending.data.status,'pending');
  assert.equal((await call(metricsPath,200,admin)).data.pending,1);
  assert.ok((await call('/admin/listings?status=pending',200,admin)).data.items.some(item => item.id === draft.data.id));
  const review = await call(mod,200,admin);
  await checkPhoto(mod + '/photo',200,'admin');
  const published = await call(mod + '/decisions',200,{ ...admin, etag:review.etag, body:{ decision:'approve' } });
  await call(mod + '/decisions',412,{ ...admin, etag:review.etag, body:{ decision:'refuse', reason:'Motif de test' } });
  const metrics = (await call(metricsPath + '?days=30',200,admin)).data;
  assert.equal(metrics.days,30);
  assert.equal(metrics.pending,0);
  assert.equal(metrics.approved,1);
  assert.equal(metrics.refused,0);
  assert.deepEqual(metrics.deposit,{ drafts:{ eligible:0, completed:0 }, sms:{ eligible:0, completed:0 } });
  // Move the real events past their observation windows without changing the audit history.
  const analyticsDb = new DatabaseSync(join(folder,'test.sqlite'));
  const day = 86400000;
  try {
    analyticsDb.prepare('UPDATE deposit_events SET occurred_at=occurred_at-?').run(8*day);
    const insert = analyticsDb.prepare('INSERT INTO deposit_events VALUES (?,?,?)');
    const abandoned = Date.now() - 9*day;
    insert.run('abandoned','draft',abandoned);
    insert.run('abandoned','sms_requested',abandoned);
    insert.run('abandoned','sms_verified',abandoned + 2*day);
  } finally {
    analyticsDb.close();
  }
  const mature = (await call(metricsPath + '?days=30',200,admin)).data.deposit;
  assert.deepEqual(mature,{ drafts:{ eligible:2, completed:1 }, sms:{ eligible:2, completed:1 } });

  assert.equal(metrics.delaySamples,1);
  assert.ok(metrics.medianMs >= 0);
  assert.equal(metrics.p90Ms,metrics.medianMs);
  const viewed = await call(publicPath,200);
  assert.deepEqual(viewed.data.photos,['/v1' + publicPath + '/photo']);
  await checkPhoto(publicPath + '/photo',200);
  assert.equal(viewed.data.map.precision,'commune');
  assert.equal('phone' in viewed.data,false);
  const list = await call('/listings?category=agricultural_land&communeId=c_testour&irrigation=yes',200);
  assert.deepEqual(list.data.items.map(item => item.id),[draft.data.id]);
  const changed = await call(own + '/phone',200,{ ...personal, etag:published.etag, method:'PUT', body:{ phone:'+21600000002' } });
  assert.equal(changed.data.status,'withdrawn');
  assert.equal(changed.data.phone.verified,false);
  await call(publicPath,404);
  await call(own + '/submit',409,{ ...personal, etag:changed.etag, body:{} });
  await stop();
  api = await start();
  await call(publicPath,404);
  await checkPhoto(publicPath + '/photo',404);
  await checkPhoto(own + '/photo',200,'particulier');
  const current = await call(own,200,personal);
  const removed = await call(own,200,{ ...personal, etag:current.etag, method:'PATCH', body:{ photo:null } });
  assert.deepEqual(removed.data.photos,[]);
  await checkPhoto(own + '/photo',404,'particulier');
  assert.equal((await call(metricsPath,200,admin)).data.approved,1);
  const audit = await call(mod + '/transitions',200,admin);
  assert.deepEqual(audit.data.items.map(item => item.newStatus),['withdrawn','published','pending']);
  const authorHistory = await call(own + '/transitions?limit=1',200,personal);
  assert.deepEqual(authorHistory.data.items,[{
    occurredAt:audit.data.items[0].occurredAt, oldStatus:'published', newStatus:'withdrawn', reason:'PHONE_CHANGED',
  }]);
  const authorNext = await call(own + '/transitions?limit=1&cursor=' + authorHistory.data.nextCursor,200,personal);
  assert.equal(authorNext.data.items[0].newStatus,'published');
  await call(own + '/transitions',404,{ role:'pro' });
  await call(own + '/transitions',401);
  await call('/me/listings/l_terrain/transitions',404,{ role:'revoque' });
  await call('/me/listings/l_terrain/transitions',200,{ role:'pro' });

  const journal = '/admin/moderation-journal';
  await call(journal,401);
  await call(journal,403,personal);
  await call(journal + '?state=invalid',422,admin);
  await call(journal + '?before=invalid',422,admin);
  const recent = await call(journal + '?limit=1',200,admin);
  assert.equal(recent.data.items[0].newStatus,'withdrawn');
  assert.equal(recent.data.items[0].listingId,draft.data.id);
  const firstAudit = await call(mod + '/transitions?limit=1',200,admin);
  const secondAudit = await call(mod + '/transitions?limit=1&cursor=' + firstAudit.data.nextCursor,200,admin);
  assert.equal(secondAudit.data.items[0].newStatus,'published');

  const pro = { role:'pro' };
  const proposal = await call('/me/listings',201,{ ...pro, body:{ organizationId:'org_demo', category:'land' } });
  const proPath = '/me/listings/' + proposal.data.id;
  const adminPath = '/admin/listings/' + proposal.data.id;
  const edited = await call(proPath,200,{ ...pro, method:'PATCH', etag:proposal.etag, body:{
    title:'Dossier pro', description:'Démonstration', communeId:'c_tunis', priceMillimes:40000000,
    attributes:{ areaM2:250, usage:'Habitation', buildability:'yes' },
  } });
  const proPhone = await call(proPath + '/phone',200,{ ...pro, method:'PUT', etag:edited.etag, body:{ phone:'+21600000003' } });
  const challenge = await call(proPath + '/sms-challenges',202,{ ...pro, etag:proPhone.etag, body:{} });
  const verified = await call(proPath + '/sms-challenges/' + challenge.data.challengeId + '/verify',200,{
    ...pro, etag:proPhone.etag, body:{ code:'123456' },
  });
  const submitted = await call(proPath + '/submit',200,{ ...pro, etag:verified.etag, body:{} });
  await call(adminPath + '/decisions',422,{ ...admin, etag:submitted.etag, body:{ decision:'refuse', reason:'   ' } });
  await call(adminPath + '/decisions',422,{ ...admin, etag:submitted.etag, body:{ decision:'refuse', reason:'a'.repeat(501) } });
  const refused = await call(adminPath + '/decisions',200,{ ...admin, etag:submitted.etag, body:{ decision:'refuse', reason:'  Photo à corriger.  ' } });
  assert.equal((await call(proPath,200,pro)).data.lastRefusalReason,'Photo à corriger.');
  const resubmitted = await call(proPath + '/submit',200,{ ...pro, etag:refused.etag, body:{} });
  assert.equal(resubmitted.data.lastRefusalReason,null);
  const expiryDb = new DatabaseSync(join(folder,'test.sqlite'));
  try {
    const row = expiryDb.prepare('SELECT data FROM listings WHERE id=?').get(proposal.data.id);
    const listing = JSON.parse(row.data);
    listing.submittedProof.verifiedAt -= 2*day;
    listing.proofs.pro -= 2*day;
    expiryDb.prepare('UPDATE listings SET data=? WHERE id=?').run(JSON.stringify(listing),proposal.data.id);
  } finally { expiryDb.close(); }
  await call(adminPath + '/decisions',412,{ ...admin, etag:resubmitted.etag, body:{ decision:'approve' } });
  const expired = await call(proPath,200,pro);
  assert.equal(expired.data.status,'draft');
  assert.equal(expired.data.returnReason,'SMS_PROOF_EXPIRED');
  assert.equal((await call(adminPath + '/transitions',200,admin)).data.items[0].actorId,'system');
  const publicFixture = await call('/admin/listings/l_terrain',200,admin);
  await call('/admin/listings/l_terrain/decisions',200,{ ...admin, etag:publicFixture.etag, body:{ decision:'withdraw', reason:'Dossier en double.' } });
  assert.equal((await call('/me/listings/l_terrain',200,pro)).data.returnReason,'Dossier en double.');
  const proHistory = await call('/me/listings/l_terrain/transitions',200,pro);
  assert.equal(proHistory.data.items[0].reason,'Dossier en double.');
  assert.equal('actorId' in proHistory.data.items[0],false);

  await call('/listings/l_terrain',404);
  const olderJournal = await call(journal + '?limit=1&before=' + recent.data.nextBefore,200,admin);
  assert.equal(olderJournal.data.items[0].newStatus,'published');
  const refusals = await call(journal + '?state=refused',200,admin);
  assert.deepEqual(refusals.data.items.map(entry => [entry.listingId,entry.actorId,entry.reason]),
    [[proposal.data.id,'admin','Photo à corriger.']]);


});

test('sessions web, contrôle d’origine et révocation professionnelle', async t => {
  const folder = await mkdtemp(join(tmpdir(),'tunisie-accounts-'));
  const database = join(folder,'accounts.sqlite');
  const db = new DatabaseSync(database);
  const accounts = createAccountStore(db);
  const password = 'Mot de passe fictif long';
  accounts.create('auteur@example.test',password,false);
  accounts.create('admin@example.test',password,true);
  accounts.setOrganization('auteur@example.test','org_test');
  const origin = 'http://127.0.0.1:3000';
  const child = spawn(process.execPath,[fileURLToPath(new URL('./index.mjs',import.meta.url))],{
    env:{...process.env, WEB_ACCOUNTS:'1', WEB_ORIGIN:origin, SMS_SIMULATOR:'0', DB_PATH:database, HOST:'127.0.0.1', PORT:'0'},
    stdio:['ignore','pipe','inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child,'exit');
      child.kill();
      await exited;
    }
    db.close();
    await rm(folder,{recursive:true,force:true});
  });
  const base = await new Promise((resolve,reject) => {
    child.stdout.once('data',data => {
      const port = String(data).match(/Listening on (\d+)/)?.[1];
      if (port) resolve('http://127.0.0.1:' + port + '/v1');
      else reject(new Error('Port du serveur introuvable.'));
    });
    child.once('error',reject);
    child.once('exit',code => reject(new Error('Serveur arrêté : ' + code)));
  });
  async function web(path, expected, {cookie, body, origin:source = origin, token, etag, method = body === undefined ? 'GET' : 'POST'} = {}) {
    const headers = {Origin:source};
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (etag) headers['If-Match'] = etag;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + path,{method,headers,body:body === undefined ? undefined : JSON.stringify(body)});
    const data = await response.json();
    assert.equal(response.status,expected,method + ' ' + path + ' · ' + JSON.stringify(data));
    return {data, cookie:response.headers.get('set-cookie'), etag:response.headers.get('etag')};
  }
  assert.deepEqual((await web('/auth/session',200)).data,{mode:'accounts',account:null,smsSimulation:false});
  assert.deepEqual((await web('/listings',200)).data.items,[]);
  await web('/admin/listings',401,{token:'dev-admin'});
  const credentials = {email:'auteur@example.test',password};
  await web('/auth/login',403,{origin:'https://other.example.test',body:credentials});
  await web('/auth/login',401,{body:{...credentials,password:'Incorrect password long'}});
  const signedIn = await web('/auth/login',200,{body:credentials});
  assert.match(signedIn.cookie,/HttpOnly; SameSite=Strict/);
  const cookie = signedIn.cookie.split(';')[0];
  const sessionResult = await web('/auth/session',200,{cookie});
  assert.equal(sessionResult.data.account.organizationId,'org_test');
  await web('/admin/listings',403,{cookie});
  await web('/me/listings',403,{cookie,origin:'https://other.example.test',body:{category:'land'}});
  const draft = await web('/me/listings',201,{cookie,body:{category:'land',organizationId:'org_test'}});
  const draftPath = '/me/listings/' + draft.data.id;
  const phone = await web(draftPath + '/phone',200,{cookie,etag:draft.etag,method:'PUT',body:{phone:'+21600000021'}});
  await web(draftPath + '/sms-challenges',503,{cookie,etag:phone.etag,body:{}});
  accounts.setOrganization('auteur@example.test',null);
  await web(draftPath,404,{cookie});
  await web('/me/listings?organizationId=org_test',403,{cookie});
  const adminSession = await web('/auth/login',200,{body:{email:'admin@example.test',password}});
  const adminCookie = adminSession.cookie.split(';')[0];
  await web('/admin/listings/' + draft.data.id,200,{cookie:adminCookie});
  await web('/auth/logout',200,{cookie,method:'POST'});
  await web('/me/listings',401,{cookie});
});
