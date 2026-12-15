import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import ort from 'onnxruntime-node';

const dir=join(import.meta.dirname,'..','models');
const json=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const tokenizer=new Tokenizer(json('tokenizer.json'),json('tokenizer_config.json'));
const model=await ort.InferenceSession.create(join(dir,'model.onnx'),{intraOpNumThreads:3,interOpNumThreads:1});
async function encode(text){
  const ids=tokenizer.encode(text.slice(0,400)).ids;
  const tensor=values=>new ort.Tensor('int64',BigInt64Array.from(values,BigInt),[1,ids.length]);
  const {last_hidden_state:h}=await model.run({input_ids:tensor(ids),attention_mask:tensor(ids.map(()=>1)),token_type_ids:tensor(ids.map(()=>0))});
  const cls=h.data.slice(0,h.dims[2]);
  const norm=Math.hypot(...cls);
  return cls.map(x=>x/norm);
}
const version='bge-small-zh-v1.5:cls:1';
export async function rank(text,rows,db){
  if(!rows.length) return [];
  const q=await encode(text);
  const cache=new Map(db?.prepare('SELECT name,title,summary FROM embeddings WHERE version=?').all(version).map(r=>[r.name,r]));
  const pending=[];
  const dot=v=>v.reduce((s,x,i)=>s+x*q[i],0);
  const unpack=b=>new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  const results=[];
  for(const row of rows){
    const hit=cache.get(row.name);
    const valid=hit && hit.title.byteLength===q.byteLength && hit.summary.byteLength===q.byteLength;
    const title=valid?unpack(hit.title):await encode(`${row.name}：${row.value}`);
    const summary=valid?unpack(hit.summary):await encode(`：${row.value}`);
    if(db && !valid) pending.push([row.name,version,title,summary,row.name,row.value,row.updated]);
    results.push({...row,score:Math.max(dot(title),dot(summary))});
  }
  if(pending.length){
    // Only index snapshots that still exist after inference. Never hold a lock while encoding.
    const put=db.prepare(`INSERT OR REPLACE INTO embeddings SELECT ?,?,?,?
      WHERE EXISTS(SELECT 1 FROM preferences WHERE name=? AND value=? AND updated=?)`);
    db.exec('BEGIN IMMEDIATE');
    try { for(const args of pending) put.run(...args); db.exec('COMMIT'); }
    catch(e){db.exec('ROLLBACK');throw e;}
  }
  return results.sort((a,b)=>b.score-a.score);
}
