import {spawn,execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {openStore,write} from './store.mjs';
import {matches,infer,unsafe} from './semantic.mjs';

const missing=`SELECT a.name,a.value,a.updated FROM active a LEFT JOIN tags t USING(name)
  WHERE t.name IS NULL AND length(a.value)<=240 ORDER BY a.updated DESC,a.name`;
const pick=db=>db.prepare(missing).all().find(r=>!unsafe(r.name+r.value));
const brief=({name,value})=>({name,value});

export async function organizeOne(db,classify=infer){
  const item=pick(db);
  if(!item)return 'empty';
  const ranked=await matches(db,item.name+'：'+item.value);
  const peer=ranked.filter(r=>r.name!==item.name && r.value.length<=240 && r.score>=0.55).sort((a,b)=>b.score-a.score)[0];
  const {topic,relation}=classify({classify:brief(item),peer:peer?brief(peer):null});
  const label=item.name.match(/配乐|分镜|人物|视频|小说|剧本|插画|文件|回复|编程|办公|生活/)?.[0]??topic;
  return write(db,()=>{
    const live=db.prepare('SELECT 1 FROM active WHERE name=? AND value=? AND updated=?');
    if([item,peer].some(r=>r&&!live.get(r.name,r.value,r.updated)))return 'stale';
    const flag=peer && ['重复','冲突'].includes(relation);
    db.prepare('INSERT OR IGNORE INTO tags VALUES(?,?,?,?)').run(item.name,label,flag?peer.name:null,flag?relation:'不同');
    return 'tagged';
  });
}

function available(){
  const result=execFileSync(join(process.env.SystemRoot,'System32','nvidia-smi.exe'),
    ['--query-gpu=utilization.gpu,memory.free','--format=csv,noheader,nounits'],{windowsHide:true,timeout:3000,encoding:'utf8'});
  const [load,free]=result.trim().split('\n')[0].split(',').map(Number);
  return load<35 && free>=4500;
}

// A shared lease keeps multiple stdio clients from launching simultaneous GPU workers.
export function startIdle(db){
  const now=Date.now();
  const ready=`id=1 AND lastUse<=? AND nextRun<=? AND NOT EXISTS(
    SELECT 1 FROM jobs WHERE state IN ('pending','running') AND started>?)`;
  const check=[now-60000,now,now-90000];
  if(!db.prepare('SELECT 1 FROM upkeep WHERE '+ready).get(...check) || !pick(db))return;
  if(!db.prepare('UPDATE upkeep SET nextRun=? WHERE '+ready).run(now+60000,...check).changes)return;
  const child=spawn(process.execPath,[import.meta.filename],{windowsHide:true,stdio:'ignore'});
  child.on('error',()=>{});
  child.unref();
  return child;
}

export function schedule(db){
  if(!existsSync(join(import.meta.dirname,'models','qwen.gguf')))return;
  if(process.env.AGENT_MEMORY_RULES_ONLY==='1' || process.env.AGENT_MEMORY_ORGANIZE==='0' || process.env.AGENT_MEMORY_DEMO==='1')return;
  setInterval(()=>{
    try{startIdle(db);}catch{/* Optional upkeep must not block retrieval. */}
  },60000).unref();
}

if(import.meta.main){
  const db=openStore();
  try{
    if(available() && db.prepare('SELECT lastUse FROM upkeep WHERE id=1').get().lastUse<=Date.now()-60000)await organizeOne(db);
  }catch{
    db.prepare('UPDATE upkeep SET nextRun=? WHERE id=1').run(Date.now()+900000);
    process.exitCode=1;
  }finally{db.close();}
}
