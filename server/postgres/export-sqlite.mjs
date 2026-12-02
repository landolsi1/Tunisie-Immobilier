import { writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { communes } from '../communes.mjs';

const [source, destination] = process.argv.slice(2);
if (!source || !destination || process.argv.length !== 4) {
  console.error('Utilisation : node server/postgres/export-sqlite.mjs BASE_SQLITE NOUVEL_EXPORT_SQL');
  process.exit(1);
}

const batchSize = 100;
const quoteJson = rows => "'" + JSON.stringify(rows).replaceAll("'","''") + "'::jsonb";
const iso = milliseconds => new Date(milliseconds).toISOString();
const base64 = value => Buffer.from(value).toString('base64');
const smsRenewalReason = 'Preuve SMS à renouveler après la migration.';

function inserts(select, rows) {
  const commands = [];
  for (let start = 0; start < rows.length; start += batchSize) {
    commands.push(select.replace('INPUT_DATA',() => quoteJson(rows.slice(start,start+batchSize))) + ';');
  }
  return commands;
}

function exportFrom(db) {
  const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const read = (table, order = '') => exists.get(table) ? db.prepare('SELECT * FROM ' + table + order).all() : [];
  if (!exists.get('listings')) throw new Error('La source ne contient pas la table des annonces.');
  const listings = read('listings').map(row => JSON.parse(row.data));
  const pending = listings.filter(listing => listing.status === 'pending');
  const memberships = read('web_memberships');
  const organizations = [...new Set([...memberships.map(item => item.organization),
    ...listings.map(item => item.organizationId)].filter(Boolean))].map(id => ({id}));
  const transitions = read('transitions',' ORDER BY rowid').map(row => ({listingId:row.listing_id,...JSON.parse(row.data)}));
  for (const listing of pending) {
    transitions.push({listingId:listing.id,actorId:'system',oldStatus:'pending',newStatus:'draft',reason:smsRenewalReason,occurredAt:new Date().toISOString()});
    listing.status = 'draft';
    listing.returnReason = smsRenewalReason;
    listing.version++;
    listing.updatedAt = transitions.at(-1).occurredAt;
  }

  return [
    'BEGIN;',
    "SET LOCAL standard_conforming_strings = on;",
    `DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM listings) OR EXISTS (SELECT 1 FROM accounts) OR EXISTS (SELECT 1 FROM communes)
      THEN RAISE EXCEPTION 'La reprise exige une base cible vide';
      END IF;
    END $$;`,
    ...inserts(`INSERT INTO accounts
      SELECT id,email,salt,decode(password_hash,'base64'),admin
      FROM jsonb_to_recordset(INPUT_DATA) AS t(id text,email text,salt text,password_hash text,admin boolean)`,
      read('web_accounts').map(account => ({...account,password_hash:base64(account.password_hash),admin:Boolean(account.admin)}))),
    ...inserts(`INSERT INTO organizations SELECT id FROM jsonb_to_recordset(INPUT_DATA) AS t(id text)`, organizations),
    ...inserts(`INSERT INTO memberships SELECT account_id,organization
      FROM jsonb_to_recordset(INPUT_DATA) AS t(account_id text,organization text)`, memberships),
    ...inserts(`INSERT INTO communes SELECT id,name,governorate,latitude,longitude
      FROM jsonb_to_recordset(INPUT_DATA) AS t(id text,name text,governorate text,latitude float8,longitude float8)`, communes),
    ...inserts(`INSERT INTO listings
      SELECT id,owner,"organizationId","communeId",category,status,title,description,"priceMillimes",attributes,
        phone,"phoneVersion",version,"submittedAt","publishedAt","updatedAt","lastRefusalReason","returnReason"
      FROM jsonb_to_recordset(INPUT_DATA) AS t(id text,owner text,"organizationId" text,"communeId" text,
        category text,status text,title text,description text,"priceMillimes" bigint,attributes jsonb,
        phone text,"phoneVersion" integer,version integer,"submittedAt" timestamptz,"publishedAt" timestamptz,
        "updatedAt" timestamptz,"lastRefusalReason" text,"returnReason" text)`, listings),
    ...inserts(`INSERT INTO listing_photos SELECT listing_id,mime,decode(bytes,'base64')
      FROM jsonb_to_recordset(INPUT_DATA) AS t(listing_id text,mime text,bytes text)`,
      read('listing_photos').map(photo => ({...photo,bytes:base64(photo.bytes)}))),
    ...inserts(`INSERT INTO moderation_transitions (listing_id,actor_id,old_status,new_status,reason,occurred_at)
      SELECT "listingId","actorId","oldStatus","newStatus",reason,"occurredAt"
      FROM jsonb_to_recordset(INPUT_DATA) AS t("listingId" text,"actorId" text,"oldStatus" text,"newStatus" text,
        reason text,"occurredAt" timestamptz)`, transitions),
    ...inserts(`INSERT INTO deposit_events SELECT listing_id,kind,occurred_at
      FROM jsonb_to_recordset(INPUT_DATA) AS t(listing_id text,kind text,occurred_at timestamptz)`,
      read('deposit_events').map(event => ({...event,occurred_at:iso(event.occurred_at)}))),
    ...inserts(`INSERT INTO measured_searches SELECT id,occurred_at,empty,opened,platform,category
      FROM jsonb_to_recordset(INPUT_DATA) AS t(id text,occurred_at timestamptz,empty boolean,opened boolean,platform text,category text)`,
      read('measured_searches').map(item => ({...item,occurred_at:iso(item.occurred_at),empty:Boolean(item.empty),
        opened:Boolean(item.opened),platform:item.platform ?? 'unknown',category:item.category ?? 'unknown'}))),
    ...inserts(`INSERT INTO web_listing_views SELECT event_id,occurred_at
      FROM jsonb_to_recordset(INPUT_DATA) AS t(event_id text,occurred_at timestamptz)`,
      read('web_listing_views').map(item => ({...item,occurred_at:iso(item.occurred_at)}))),
    'COMMIT;',
  ].join('\n\n');
}

let db;
try {
  db = new DatabaseSync(source,{readOnly:true});
  db.exec('BEGIN');
  const sql = exportFrom(db);
  db.exec('COMMIT');
  await writeFile(destination,sql,{flag:'wx',mode:0o600});
  console.log('Export PostgreSQL créé.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { db?.close(); }
