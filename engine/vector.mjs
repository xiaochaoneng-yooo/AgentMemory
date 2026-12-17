import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import ort from 'onnxruntime-node';
import { memoryParts } from '../store.mjs';

const dir=join(import.meta.dirname,'..','models');
const json=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const tokenizer=new Tokenizer(json('tokenizer.json'),json('tokenizer_config.json'));
const model=await ort.InferenceSession.create(join(dir,'model.onnx'),{intraOpNumThreads:3,interOpNumThreads:1});
async function encode(text){
  const ids=tokenizer.encode(text.slice(0,400)).ids;
  if(ids.length>512)ids.splice(511,ids.length-512);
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
  const best=v=>{
    let score=-Infinity;
    for(let offset=0;offset<v.length;offset+=q.length){
      let sum=0;
      for(let i=0;i<q.length;i++)sum+=v[offset+i]*q[i];
      score=Math.max(score,sum);
    }
    return score;
  };
  const unpack=b=>new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  const results=[];
  for(const row of rows){
    const hit=cache.get(row.name);
    // The model input is shorter than a memory part. Store all sub-vectors in
    // the existing BLOBs so one edit still invalidates the entire index atomically.
    const size=Math.max(2,400-row.name.length-1);
    const pieces=row.value.length<=size?[row.value]:memoryParts(row.value).flatMap(part=>
      memoryParts(part,/[\uD800-\uDBFF]/.test(part)?Math.floor(size/2):size));
    const bytes=q.byteLength*pieces.length;
    const valid=hit && hit.title.byteLength===bytes && hit.summary.byteLength===bytes;
    const title=valid?unpack(hit.title):new Float32Array(q.length*pieces.length);
    const summary=valid?unpack(hit.summary):new Float32Array(q.length*pieces.length);
    if(!valid){
      const seen=new Map();
      for(const [i,piece] of pieces.entries()){
        const prev=seen.get(piece),start=i*q.length;
        if(prev!==undefined){
          title.copyWithin(start,prev,prev+q.length);
          summary.copyWithin(start,prev,prev+q.length);
        }else{
          title.set(await encode(`${row.name}：${piece}`),start);
          summary.set(await encode(`：${piece}`),start);
          seen.set(piece,start);
        }
      }
    }
    if(db && !valid) pending.push([row.name,version,title,summary,row.name,row.value,row.updated]);
    results.push({...row,score:Math.max(best(title),best(summary))});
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
