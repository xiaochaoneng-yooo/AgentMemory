import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {z} from 'zod';
import {openStore,initStore,write,mark,recordHits,validMemory,maxMemory,partSize,memoryParts} from './store.mjs';
import {blocked,canonical,propose,queueDraft,reviewHint} from './semantic.mjs';

const identity={name:z.string().trim().min(1).max(40),updated:z.string(),id:z.union([z.number().int().positive(),z.string().regex(/^agent:[1-9]\d*$/)]).optional()};
const request=z.union([
  z.strictObject({...identity,action:z.literal('remove')}),
  z.strictObject({...identity,action:z.literal('save'),value:z.string().trim().min(1).refine(validMemory),
    importance:z.number().int().min(1).max(5),until:z.number().int().min(0).max(8640000000000000).nullable()})
]);
export function change(db,input,onPair){
  const {action,id,name,value,importance,until,updated}=request.parse(input);
  let pair;
  const status=write(db,()=>{
    const agent=typeof id==='string';
    const row=id?db.prepare(`SELECT * FROM ${agent?'agent_waiting':'waiting'} WHERE id=? AND name=? AND updated=?`).get(id,name,updated)
      :db.prepare('SELECT * FROM memory_list WHERE name=? AND updated=?').get(name,updated);
    if(!row)return 409;
    if(action==='remove'){
      if(agent)db.prepare('DELETE FROM drafts WHERE name=?').run(name);
      else if(id)db.prepare('DELETE FROM proposals WHERE id=?').run(id);
      else db.prepare('DELETE FROM preferences WHERE name=?').run(name);
      return 200;
    }
    if(blocked(name,value))return 422;
    const meta=agent?db.prepare('SELECT * FROM draft_info WHERE id=?').get(Number(id.slice(6))):null;
    const now=new Date(Math.max(Date.now(),(Date.parse(updated)||0)+1,(Date.parse(row.base)||0)+1)).toISOString();
    if(id && value!==row.value && db.prepare(`SELECT 1 FROM preferences WHERE value=? AND name<>?
      UNION ALL SELECT 1 FROM drafts WHERE value=? UNION ALL SELECT 1 FROM proposals WHERE value=?`).get(value,name,value,value))return 409;
    if(id && !row.base){
      if(!db.prepare('INSERT OR IGNORE INTO preferences VALUES(?,?,?)').run(name,value,now).changes)return 409;
    }else db.prepare('UPDATE preferences SET value=?,updated=? WHERE name=?').run(value,now,name);
    mark(db,name,'verified',importance,until);
    if(meta?.origin==='model' && (until===null||until>Date.now())){
      if(meta.session && Date.parse(updated)>Date.now()-600000 &&
        !db.prepare('SELECT 1 FROM jobs WHERE session=? AND started>?').get(meta.session,Date.parse(updated)))
        db.prepare('INSERT OR REPLACE INTO focus VALUES(?,?,?)').run(meta.session,name,Date.parse(updated)+600000);
      if(meta.prior){
        const prior=db.prepare('SELECT name,value,updated FROM active WHERE name=? AND updated=?').get(meta.prior,meta.priorUpdated);
        if(prior)pair=[{name,value,updated:now},prior];
      }
    }
    return 200;
  });
  if(pair)onPair?.(...pair);
  return status;
}

export async function review(db,input){
  let summary;
  const status=change(db,input,(fresh,prior)=>{
    summary=propose(db,fresh,prior,['回复语言','回复风格','人物身高标尺','人物视角','文件存放','字幕导出','视频后期','细节保留']);
  });
  try{await summary;return {status};}
  catch{return {status,warning:'已保存，额外归纳未完成。'};}
}

export function snapshot(db,mode){
  const since=db.prepare('SELECT since FROM tracking').get().since;
  const memories=db.prepare(`SELECT m.*,s.lastHit,s.via,coalesce(s.hits,0) hits,t.relation,p.name peer
    FROM memory_list m LEFT JOIN recall_stats s USING(name) LEFT JOIN tags t USING(name)
    LEFT JOIN active p ON p.name=t.peer ORDER BY m.importance DESC,m.updated DESC`).all();
  const now=Date.now(),keys=new Map(),opposites=new Map();
  const polarityKey=v=>v.replace(/不要|不再|必须|需要|禁止|无需|不用|不应|不|应当|应该|请勿|要/g,'');
  for(const r of memories){
    if(r.until!=null && r.until<=now)continue;
    r.idle=now-Math.max(since,Date.parse(r.updated)||0,r.lastHit||0)>=90*86400000;
    const key=canonical(r.value);
    if(keys.has(key)){r.peer=keys.get(key);r.relation='重复';}else keys.set(key,r.name);
    const plain=polarityKey(key);
    if(plain.length>=4)opposites.set(plain,r.name);
  }
  const pending=db.prepare('SELECT * FROM waiting ORDER BY id DESC').all();
  for(const p of pending){
    p.until=p.deadline===9000000000000000?null:p.deadline;
    p.confidence=40;p.importance=3;p.source='summary';
  }
  pending.unshift(...db.prepare(`SELECT w.*,i.origin FROM agent_waiting w LEFT JOIN draft_info i
    ON i.id=CAST(substr(w.id,7) AS INTEGER) ORDER BY w.updated DESC`).all());
  for(const r of pending){
    if(r.origin)r.source=r.origin;
    if(r.previous)r.relation='更正';
    else{
      const key=canonical(r.value),plain=polarityKey(key);
      if(keys.has(key)){r.peer=keys.get(key);r.relation='重复';}
      else if(opposites.has(plain)){r.peer=opposites.get(plain);r.relation='冲突';}
      else if(plain.length>=4)opposites.set(plain,r.name);
      keys.set(key,r.name);
    }
  }
  const jobs=db.prepare('SELECT id,state,started FROM jobs ORDER BY id DESC LIMIT 10').all();
  for(const job of jobs)if(['pending','running'].includes(job.state)&&Date.now()-job.started>90000)job.state='expired';
  for(const row of [...memories,...pending])if(row.value.length>partSize)row.partCount=memoryParts(row.value).length;
  return {mode,memories,pending,jobs,since,maxMemory,partSize};
}

export function qualityCheck(){
  const db=new DatabaseSync(':memory:');
  const failed=[];let total=0;
  function check(label,ok){total++;if(!ok)failed.push(label);}
  try{
    initStore(db);
    for(const text of ['这次写详细','本轮不加标题','不要记住用中文','仅此项目采用横版','别自动记录我的偏好','例如以后写短句','密码示例','我喜欢早上写周报，这条不要写进记忆','别把这段话存入记忆库'])
      check('误记拦截 '+(total+1),queueDraft(db,{name:'示意',value:text})==='blocked');
    for(const text of ['我强调过很多次，导出前核对格式','每次汇报先写结论，复盘除外','以后摘要默认用短句'])
      check('长期提示 '+(total+1),reviewHint(text,false));
    for(const text of ['这次以后再说','不要记我喜欢蓝色','别人说“以后先写结论”','我喜欢这份项目设计'])
      check('无关提示 '+(total+1),!reviewHint(text,false));
    const name='汇报',value='汇报先写结论，复盘除外';
    check('候选入列',queueDraft(db,{name,value})==='review');
    check('待审隔离',!db.prepare('SELECT 1 FROM active').get());
    check('同义去重',queueDraft(db,{name:'排版',value:'汇报先列出结论，复盘除外。'})==='duplicate');
    check('否定保留',canonical('回复简洁')!==canonical('回复不要简洁'));
    check('例外保留',canonical(value)!==canonical('汇报先写结论'));
    const {id,updated}=snapshot(db).pending[0];
    const input={action:'save',id,name,value,updated,importance:3,until:null};
    check('审核',change(db,input)===200);
    check('迟到审核',change(db,input)===409);
    const row=db.prepare('SELECT name,value FROM active WHERE name=?').get(name);
    check('精确取回',row?.value===value);
    check('无关检索',!db.prepare('SELECT 1 FROM active WHERE name=?').get('无关名称'));
    recordHits(db,[row],'mcp');check('命中计数',snapshot(db).memories[0].hits===1);
    check('冲突保护',queueDraft(db,{name,value:'汇报按时间顺序',previous:'错误原值'})==='stale');
    return {time:Date.now(),total,passed:total-failed.length,failed};
  }catch{return {time:Date.now(),error:true};}finally{db.close();}
}

export function serve(db,mode){
  let quality=qualityCheck();
  const timer=setInterval(()=>{quality=qualityCheck();},86400000);
  timer.unref();
  const files=new Map([['/','index.html'],['/panel.js','panel.js'],['/panel.css','panel.css'],['/lucide.min.js','lucide.min.js']]);
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    const send=(status,data={},type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
      res.end(Buffer.isBuffer(data)?data:JSON.stringify(data));
    };
    try{
      if(req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))return send(403);
      if(req.method==='GET' && files.has(req.url)){
        const file=files.get(req.url);
        return send(200,readFileSync(join(import.meta.dirname,'ui',file)),file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');
      }
      if(req.url!=='/api' || req.headers['x-memory-panel']!=='1')return send(403);
      if(req.method==='GET')return send(200,{...snapshot(db,mode),quality});
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return send(403);
      let body='';req.setEncoding('utf8');
      for await(const chunk of req){body+=chunk;if(body.length>maxMemory*12+4096)return send(413);}
      const {status,warning}=await review(db,JSON.parse(body));
      return send(status,{warning});
    }catch(err){send(err instanceof z.ZodError || err instanceof SyntaxError?400:500);}
  });
  server.once('close',()=>clearInterval(timer));
  return server;
}

export function preview(){
  const db=new DatabaseSync(':memory:');initStore(db);
  const now=new Date().toISOString();
  for(const [name,value,source,importance,days] of [
    ['周报结构','周报先写结论，再列出关键数据。','model',5],['调研报告结构','调研报告先写结论，再展开分析。','model',4],
    ['回复风格','回复尽量简洁','rule',4],['插画配色','科普插图优先用雾蓝色和浅绿色。','manual',3,30],
    ['会议纪要','把负责人和截止时间列在每项行动后。','verified',3],['阅读清单','阅读清单按作者姓氏排列。','manual',2,-1]
  ]){
    db.prepare('INSERT INTO preferences VALUES(?,?,?)').run(name,value,now);
    mark(db,name,source,importance,days?Date.now()+days*86400000:null);
  }
  db.prepare('INSERT INTO proposals(name,value,a,b,updated) VALUES(?,?,?,?,?)').run('结论先行','写周报和调研报告都习惯先给结论。','周报结构','调研报告结构',now);
  db.prepare('INSERT INTO drafts(name,value,updated,base) VALUES(?,?,?,?)').run('会议纪要','会议纪要列负责人和期限；头脑风暴只记录结论。',now,now);
  return db;
}

if(import.meta.main){
  const demo=process.argv.includes('--preview');
  const db=demo?preview():openStore();
  const server=serve(db,demo?'虚构演示 · 仅内存':process.env.AGENT_MEMORY_DEMO==='1'?'演示库':'共享库');
  server.listen(demo?17864:17863,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port+'/';
    console.log('记忆管理：'+url+'   关闭窗口停止服务。');
    if(process.argv.includes('--open'))spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true});
  });
}
