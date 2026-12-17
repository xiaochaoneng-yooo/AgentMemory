import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const partSize=1000, maxMemory=10000;
// Keep a single canonical value for compare-and-swap and approval. Derive ordered,
// lossless parts for delivery and indexing, never independent editable fragments.
export function memoryParts(text,size=partSize){
  if(text.length<=size)return [text];
  const chars=Array.from(text),parts=[];
  for(let start=0;start<chars.length;){
    let end=Math.min(start+size,chars.length);
    if(end<chars.length){
      for(let i=end;i>start+size/2;i--){
        if(/[。！？；!?;]/u.test(chars[i-1]) || (chars[i-1]==='.' && /\s/.test(chars[i]))){end=i;break;}
      }
    }
    parts.push(chars.slice(start,end).join(''));
    start=end;
  }
  return parts;
}

export const validMemory=value=>value.length<=maxMemory*2 && value.isWellFormed() &&
  !value.includes('\0') && Array.from(value).length<=maxMemory;
export const lengthHint=`每段 ${partSize} 字符，超长自动分段，单次最多 ${maxMemory} 字符`;

export const sensitive = /密码|密钥|令牌|口令|私钥|password|secret|token|bearer|api[ _-]?key|private key|[a-z0-9_-]{32,}|[a-z]:[\\/]|https?:\/\//i;
export function openStore() {
  const dir = join(import.meta.dirname, process.env.AGENT_MEMORY_DEMO === '1' ? 'demo' :
    process.env.AGENT_MEMORY_TRIAL === '1' ? 'connect-data' : 'data');
  mkdirSync(dir,{ recursive:true });
  const db = new DatabaseSync(join(dir,'preferences.sqlite'));
  initStore(db);
  return db;
}

export function initStore(db) {
  db.exec(`PRAGMA busy_timeout=2500; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS preferences (
      name TEXT PRIMARY KEY, value TEXT NOT NULL, updated TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS embeddings (
      name TEXT PRIMARY KEY REFERENCES preferences(name) ON DELETE CASCADE,
      version TEXT NOT NULL, title BLOB NOT NULL, summary BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS focus (
      session TEXT PRIMARY KEY, name TEXT NOT NULL REFERENCES preferences(name) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, started INTEGER, state TEXT
    );
    CREATE TABLE IF NOT EXISTS revisions (id INTEGER PRIMARY KEY, number INTEGER NOT NULL);
    INSERT OR IGNORE INTO revisions VALUES(1,0);
    CREATE TRIGGER IF NOT EXISTS pref_edit AFTER UPDATE ON preferences BEGIN
      DELETE FROM embeddings WHERE name=old.name;
      DELETE FROM focus WHERE name=old.name;
      UPDATE revisions SET number=number+1 WHERE id=1;
    END;
    CREATE TRIGGER IF NOT EXISTS pref_remove AFTER DELETE ON preferences BEGIN
      UPDATE revisions SET number=number+1 WHERE id=1;
    END;
    CREATE TABLE IF NOT EXISTS details (
      name TEXT PRIMARY KEY REFERENCES preferences(name) ON DELETE CASCADE,
      source TEXT NOT NULL, importance INTEGER NOT NULL CHECK(importance BETWEEN 1 AND 5), until INTEGER
    );
    CREATE VIEW IF NOT EXISTS memory_list AS
      SELECT p.*,coalesce(d.source,'legacy') source,coalesce(d.importance,3) importance,d.until,
        CASE d.source WHEN 'verified' THEN 100 WHEN 'manual' THEN 95 WHEN 'rule' THEN 90 WHEN 'model' THEN 70 ELSE 50 END confidence
      FROM preferences p LEFT JOIN details d USING(name);
    CREATE VIEW IF NOT EXISTS active AS SELECT * FROM memory_list
      WHERE until IS NULL OR until>unixepoch('subsec')*1000;
    CREATE TABLE IF NOT EXISTS proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, value TEXT UNIQUE NOT NULL,
      a TEXT NOT NULL REFERENCES preferences(name) ON DELETE CASCADE,
      b TEXT NOT NULL REFERENCES preferences(name) ON DELETE CASCADE,
      updated TEXT NOT NULL, UNIQUE(a,b), CHECK(a<b)
    );
    CREATE VIEW IF NOT EXISTS waiting AS
      SELECT s.*,x.value first,y.value second, min(coalesce(x.until,9000000000000000),coalesce(y.until,9000000000000000)) deadline
      FROM proposals s JOIN active x ON x.name=s.a JOIN active y ON y.name=s.b;
    CREATE TRIGGER IF NOT EXISTS invalidate_suggestions AFTER UPDATE ON preferences BEGIN
      DELETE FROM proposals WHERE a=old.name OR b=old.name OR name=new.name OR value=new.value;
    END;
    CREATE TRIGGER IF NOT EXISTS consume_suggestions AFTER INSERT ON preferences BEGIN
      DELETE FROM proposals WHERE name=new.name OR value=new.value;
    END;
    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, value TEXT UNIQUE NOT NULL,
      updated TEXT NOT NULL, base TEXT
    );
    CREATE VIEW IF NOT EXISTS agent_waiting AS SELECT 'agent:'||d.id id,d.name,d.value,d.updated,d.base,
      a.value previous, a.until, coalesce(a.importance,3) importance, 'agent' source,40 confidence
      FROM drafts d LEFT JOIN active a USING(name)
      WHERE (d.base IS NULL AND a.name IS NULL) OR d.base=a.updated;
    CREATE TRIGGER IF NOT EXISTS clear_draft_insert AFTER INSERT ON preferences BEGIN
      DELETE FROM drafts WHERE name=new.name OR value=new.value;
    END;
    CREATE TRIGGER IF NOT EXISTS clear_draft_edit AFTER UPDATE ON preferences BEGIN
      DELETE FROM drafts WHERE name=old.name OR name=new.name OR value=new.value;
    END;
    CREATE TRIGGER IF NOT EXISTS clear_draft_delete AFTER DELETE ON preferences BEGIN
      DELETE FROM drafts WHERE name=old.name;
    END;
    CREATE TABLE IF NOT EXISTS delivered (
      session TEXT NOT NULL,name TEXT NOT NULL REFERENCES preferences(name) ON DELETE CASCADE,
      sent INTEGER NOT NULL, PRIMARY KEY(session,name)
    );
    CREATE INDEX IF NOT EXISTS delivery_age ON delivered(sent);
    CREATE TABLE IF NOT EXISTS draft_info (
      id INTEGER PRIMARY KEY REFERENCES drafts(id) ON DELETE CASCADE,
      origin TEXT NOT NULL, session TEXT, prior TEXT REFERENCES preferences(name) ON DELETE SET NULL,
      priorUpdated TEXT
    );
    CREATE TABLE IF NOT EXISTS recall_stats (
      name TEXT PRIMARY KEY REFERENCES preferences(name) ON DELETE CASCADE,
      lastHit INTEGER NOT NULL, hits INTEGER NOT NULL, via TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tracking (id INTEGER PRIMARY KEY, since INTEGER NOT NULL);
    INSERT OR IGNORE INTO tracking VALUES(1,CAST(unixepoch('subsec')*1000 AS INTEGER));
    CREATE TRIGGER IF NOT EXISTS reset_hits AFTER UPDATE ON preferences BEGIN
      DELETE FROM recall_stats WHERE name=old.name;
    END;
    CREATE TABLE IF NOT EXISTS tags (
      name TEXT PRIMARY KEY REFERENCES preferences(name) ON DELETE CASCADE, topic TEXT NOT NULL,
      peer TEXT REFERENCES preferences(name) ON DELETE CASCADE, relation TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS upkeep (id INTEGER PRIMARY KEY, lastUse INTEGER, nextRun INTEGER);
    INSERT OR IGNORE INTO upkeep VALUES(1,0,0);
    CREATE TRIGGER IF NOT EXISTS expire_helpers AFTER UPDATE ON preferences BEGIN
      DELETE FROM delivered WHERE name=old.name;
      DELETE FROM tags WHERE name=old.name OR peer=old.name;
    END;`);
}

export function touch(db){
  db.prepare('UPDATE upkeep SET lastUse=? WHERE id=1').run(Date.now());
}

// Keep only counters per active preference, never query text or a history of callers.
export function recordHits(db,rows,via){
  if(!rows.length)return;
  const save=db.prepare(`INSERT INTO recall_stats(name,lastHit,hits,via)
    SELECT name,?,1,? FROM active WHERE name=? AND value=?
    ON CONFLICT(name) DO UPDATE SET lastHit=excluded.lastHit,hits=hits+1,via=excluded.via`);
  const now=Date.now();
  for(const r of rows)save.run(now,via,r.name,r.value);
}

export function mark(db,name,source,importance,until){
  const prior=db.prepare('SELECT importance,until FROM active WHERE name=?').get(name);
  db.prepare('INSERT OR REPLACE INTO details VALUES(?,?,?,?)').run(name,source,
    importance??prior?.importance??3,until===undefined?prior?.until??null:until);
}

export function write(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try { const result=fn(); db.exec('COMMIT'); return result; }
  finally { if(db.isTransaction) db.exec('ROLLBACK'); }
}
