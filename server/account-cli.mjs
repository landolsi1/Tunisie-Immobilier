import { DatabaseSync } from 'node:sqlite';
import { createAccountStore } from './accounts.mjs';

const [command, email, option] = process.argv.slice(2);
if (!process.env.DB_PATH) {
  console.error('Définis DB_PATH vers la base utilisée par le serveur.');
  process.exit(1);
}
const db = new DatabaseSync(process.env.DB_PATH);
db.exec('PRAGMA busy_timeout=5000');
try {
  const accounts = createAccountStore(db);
  if (command === 'create' && email && (!option || option === '--admin')) {
    if (process.stdin.isTTY) throw new Error('Passe le mot de passe sur l’entrée standard depuis une source protégée.');
    process.stdin.setEncoding('utf8');
    let password = '';
    for await (const chunk of process.stdin) {
      password += chunk;
      if (password.length > 130) throw new Error('Mot de passe trop long.');
    }
    accounts.create(email,password.replace(/\r?\n$/, ''),option === '--admin');
    console.log('Compte créé.');
  } else if (command === 'join' && email && option) {
    accounts.setOrganization(email,option);
    console.log('Adhésion enregistrée.');
  } else if (command === 'revoke' && email && !option) {
    accounts.setOrganization(email,null);
    console.log('Adhésion révoquée.');
  } else {
    throw new Error('Commandes : create COURRIEL [--admin], join COURRIEL ORGANISATION, revoke COURRIEL.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
