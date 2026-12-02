import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

const cookieName = 'tn_session';
const sessionDuration = 8 * 60 * 60;
const loginWindow = 15 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest('hex');
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const salt = () => randomBytes(16).toString('hex');
const hash = (password, key) => scryptSync(password,key,64);

export function createAccountStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS web_accounts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password_hash BLOB NOT NULL,
      admin INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS web_memberships (
      account_id TEXT PRIMARY KEY REFERENCES web_accounts(id), organization TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS web_sessions (
      digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES web_accounts(id), expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS web_session_expiration ON web_sessions (expires);
    CREATE TABLE IF NOT EXISTS web_login_attempts (email TEXT NOT NULL, occurred_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS web_login_window ON web_login_attempts (occurred_at);
  `);
  const dummySalt = salt();
  const dummyHash = hash('mot de passe factice',dummySalt);

  function tokenFrom(headers) {
    return headers.cookie?.match(/(?:^|;\s*)tn_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  }

  return {
    create(emailInput, password, admin) {
      const email = normalizeEmail(emailInput);
      if (!validEmail(email)) throw new Error('Adresse courriel invalide.');
      if (!validPassword(password)) throw new Error('Le mot de passe doit comporter de 12 à 128 caractères.');
      if (db.prepare('SELECT 1 FROM web_accounts WHERE email=?').get(email)) throw new Error('Ce compte existe déjà.');
      const key = salt();
      db.prepare('INSERT INTO web_accounts VALUES (?,?,?,?,?)').run(randomUUID(),email,key,hash(password,key),Number(admin));
    },
    setOrganization(emailInput, organization) {
      const account = db.prepare('SELECT id FROM web_accounts WHERE email=?').get(normalizeEmail(emailInput));
      if (!account) throw new Error('Compte introuvable.');
      if (organization === null) {
        db.prepare('DELETE FROM web_memberships WHERE account_id=?').run(account.id);
        return;
      }
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(organization)) throw new Error('Identifiant d’organisation invalide.');
      db.prepare('INSERT OR REPLACE INTO web_memberships VALUES (?,?)').run(account.id,organization);
    },
    login(emailInput, password) {
      const email = normalizeEmail(emailInput);
      if (!validEmail(email) || !validPassword(password)) return {invalid:true};
      const time = Date.now();
      db.prepare('DELETE FROM web_login_attempts WHERE occurred_at<=?').run(time-loginWindow);
      const {allAttempts, matchingAttempts} = db.prepare(`
        SELECT COUNT(*) AS allAttempts, COUNT(CASE WHEN email=? THEN 1 END) AS matchingAttempts
        FROM web_login_attempts
      `).get(email);
      if (matchingAttempts >= 8 || allAttempts >= 120) return {limited:true};
      const account = db.prepare('SELECT id, salt, password_hash FROM web_accounts WHERE email=?').get(email);
      const verified = timingSafeEqual(hash(password,account?.salt ?? dummySalt),account?.password_hash ?? dummyHash);
      if (!account || !verified) {
        db.prepare('INSERT INTO web_login_attempts VALUES (?,?)').run(email,time);
        return {invalid:true};
      }
      db.prepare('DELETE FROM web_login_attempts WHERE email=?').run(email);
      db.prepare('DELETE FROM web_sessions WHERE expires<=?').run(time);
      const token = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO web_sessions VALUES (?,?,?)').run(digest(token),account.id,time+sessionDuration*1000);
      return {token};
    },
    user(headers) {
      const token = tokenFrom(headers);
      if (!token) return null;
      const row = db.prepare(`
        SELECT a.id, a.email, a.admin, m.organization AS org
        FROM web_sessions s JOIN web_accounts a ON a.id=s.account_id
        LEFT JOIN web_memberships m ON m.account_id=a.id
        WHERE s.digest=? AND s.expires>?
      `).get(digest(token),Date.now());
      return row ? {...row,admin:Boolean(row.admin)} : null;
    },
    logout(headers) {
      const token = tokenFrom(headers);
      if (token) db.prepare('DELETE FROM web_sessions WHERE digest=?').run(digest(token));
    },
  };
}

export function sessionCookie(token, secure) {
  return `${cookieName}=${token}; Path=/v1; HttpOnly; SameSite=Strict; Max-Age=${token ? sessionDuration : 0}${secure ? '; Secure' : ''}`;
}
