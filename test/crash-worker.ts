import { Journal } from '../src/journal.js';
import { workflow } from '../src/omega.js';
const db = new Journal(process.argv[2]);
await workflow(db, 'test', 'hard-kill', [
  { name: 'inspect', execute: async () => 'first operation' },
  { name: 'publish', execute: async () => {
    const id = await db.effect('publish', async () => {
      db.set('remote', (db.get<number>('remote') ?? 0) + 1);
      process.kill(process.pid, 'SIGKILL');
      return 1;
    }, async () => db.get<number>('remote'));
    return String(id);
  } }
]);
db.close();
