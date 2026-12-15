import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { openStore } from './store.mjs';
import { processJob } from './semantic.mjs';

// Messages arrive over stdin, never via command line, logs or the SQLite job table.
const job=JSON.parse(readFileSync(0,'utf8'));
const db=openStore();
let state='failed',claimed=false;
try {
  const claim=db.prepare(`UPDATE jobs SET state='running' WHERE id=? AND state='pending'
    AND NOT EXISTS (SELECT 1 FROM jobs WHERE id<? AND state IN ('pending','running'))`);
  const expire=db.prepare(`UPDATE jobs SET state='expired' WHERE started<? AND state IN ('pending','running')`);
  const deadline=Date.now()+60000;
  const current=db.prepare('SELECT state FROM jobs WHERE id=?');
  while(Date.now()<deadline){
    expire.run(Date.now()-90000);
    if(current.get(job.id)?.state!=='pending')break;
    if(claim.run(job.id,job.id).changes){
      claimed=true;
      state=await processJob(db,job);
      break;
    }
    await delay(180);
  }
} finally {
  db.prepare('UPDATE jobs SET state=? WHERE id=? AND state=?').run(state,job.id,claimed?'running':'pending');
  db.close();
}
