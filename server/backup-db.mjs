import { chmod, link, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const [source, destination] = process.argv.slice(2);
if (!source || !destination || process.argv.length !== 4) {
  console.error('Utilisation : node server/backup-db.mjs BASE_SOURCE NOUVEAU_FICHIER');
  process.exit(1);
}

const output = resolve(destination);
let folder;
let input;
try {
  input = new DatabaseSync(resolve(source),{readOnly:true});
  input.exec('PRAGMA busy_timeout=5000');
  folder = await mkdtemp(join(dirname(output),'.tunisie-backup-'));
  const temp = join(folder,'snapshot.sqlite');
  await backup(input,temp);
  const snapshot = new DatabaseSync(temp,{readOnly:true});
  try {
    const report = snapshot.prepare('PRAGMA quick_check').all();
    if (report.length !== 1 || report[0].quick_check !== 'ok') throw new Error('La copie SQLite ne passe pas le contrôle d’intégrité.');
  } finally { snapshot.close(); }
  await chmod(temp,0o600);
  await link(temp,output);
  console.log('Copie SQLite vérifiée et créée.');
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'Le fichier de destination existe déjà.' : error.message);
  process.exitCode = 1;
} finally {
  input?.close();
  if (folder) await rm(folder,{recursive:true,force:true});
}
