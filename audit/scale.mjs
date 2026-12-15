import {DatabaseSync} from 'node:sqlite';
import {initStore,write} from '../store.mjs';
import {relevant} from '../semantic.mjs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const db=new DatabaseSync(':memory:');initStore(db);
const insert=db.prepare('INSERT INTO preferences VALUES(?,?,?)');
const gpu=()=>{try{return execFileSync('nvidia-smi',['--query-gpu=memory.used,utilization.gpu','--format=csv,noheader,nounits'],{encoding:'utf8',windowsHide:true}).trim()}catch{return null}};
const targets=['酒店隔音','插画配色','配乐选择'];
const queries=['度假住哪儿能睡得安静些？','这幅画应该用哪种色调','给短片选背景音乐','计算七乘以八','天气会转晴吗'];
const before=gpu();let n=0;
for(const size of [100,1000,5000,10000,50000]){
  if(size>Number(process.argv[2]||50000))break;
  const start=n;
  write(db,()=>{while(n<size){
    const kind=['文档','图表','月报','表格','报表'][n%5];
    insert.run(targets[n]??`${kind}排版${n}`,['订酒店优先考虑隔音效果','优先使用雾蓝色，夜景除外','视频配乐不要人声'][n]??`第${n}份${kind}用${n%9+10}号字`,new Date(n).toISOString());n++;
  }});
  const cpu=process.cpuUsage(),t=performance.now();
  await relevant(db,queries[0]);
  const cold=Math.round(performance.now()-t);
  assert.equal(db.prepare('SELECT count(*) n FROM embeddings').get().n,n);
  const times=[],hits=[];
  for(const [i,q] of queries.entries()){
    const st=performance.now(),out=(await relevant(db,q)).slice(0,3);
    times.push(Math.round(performance.now()-st));hits.push(i<3?out.some(r=>r.name===targets[i]):out.length===0);
  }
  const used=process.cpuUsage(cpu);times.sort((a,b)=>a-b);
  console.log(JSON.stringify({size,newRows:size-start,cold,median:times[2],max:times[4],hits,cpuMs:Math.round((used.user+used.system)/1000),peakMiB:Math.round(process.resourceUsage().maxRSS/1024),gpuBefore:before,gpuAfter:gpu()}));
  if(!hits.every(Boolean))process.exitCode=1;
}
db.close();
