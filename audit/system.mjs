import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {join,resolve} from 'node:path';
import {mkdirSync,mkdtempSync,copyFileSync,existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {change,snapshot} from '../panel.mjs';
import {organizeOne} from '../organize.mjs';
const root=resolve(import.meta.dirname,'..'),work=join(root,'audit-run');
mkdirSync(work,{recursive:true});const dir=mkdtempSync(join(work,'clients-'));
for(const f of ['server','semantic','store','organize','auto','worker'])copyFileSync(join(root,f+'.mjs'),join(dir,f+'.mjs'));
const loader=`import {registerHooks} from 'node:module';registerHooks({resolve(s,c,next){return s==='./engine/vector.mjs'?{url:'${new URL('../engine/vector.mjs',import.meta.url)}',shortCircuit:true}:next(s,c)}})`;
const pre=['--import','data:text/javascript,'+encodeURIComponent(loader)];
const env={AGENT_MEMORY_DEMO:'1',AGENT_MEMORY_ORGANIZE:'0',TEMP:dir,TMP:dir,NODE_DISABLE_COMPILE_CACHE:'1'};
Object.assign(process.env,env);
const {openStore}=await import(pathToFileURL(join(dir,'store.mjs'))),db=openStore();
const clients=[],failures=[];let checks=0;
function check(condition,reason){checks++;if(!condition)failures.push(reason)}
async function connect(i){
  const client=clients[i]=new Client({name:`audit-${i}`,version:'1'});
  const args=[...pre,join(dir,'server.mjs')];if(i%2)args.push('--compact');if(i<2)args.push(join(root,'fixtures',i?'b':'a'));
  await client.connect(new StdioClientTransport({command:process.execPath,args,env}));
  return client;
}
async function call(i,action,args={}){
  const merged=i%2 && action!=='project_memory';
  const result=await clients[i].callTool({name:merged?'memory':action,arguments:merged?{action,...args}:args});
  return result.isError?null:JSON.parse(result.content[0].text);
}
const all=fn=>Promise.all(clients.map((_,i)=>fn(i)));
const hook=prompt=>{
  const p=spawnSync(process.execPath,[...pre,join(dir,'auto.mjs')],{env:process.env,input:JSON.stringify({prompt,session_id:'mock',hook_event_name:'UserPromptSubmit'}),encoding:'utf8'});
  assert.equal(p.status,0);return JSON.parse(p.stdout);
};
const get=name=>db.prepare('SELECT * FROM memory_list WHERE name=?').get(name);
try{
  await Promise.all([0,1,2,3,4].map(connect));
  for(const [i,c] of clients.entries()){
    const tools=(await c.listTools()).tools;check(tools.length===(i%2?1:5)+(i<2?1:0),'tool count '+i);
    if(i===3 && process.argv[2]){
      const {getEncoding}=await import(pathToFileURL(resolve(process.argv[2])));
      const count=getEncoding('o200k_base').encode(c.getInstructions()+'\n'+JSON.stringify(tools)).length;
      console.log({toolTokens:count});check(count<=300,'tool tokens');
    }
    if(i>=2)check(!tools.some(t=>t.name==='project_memory'),'unbound project');
  }
  for(const [i,key,other] of [[0,'松石绿','宋体'],[1,'宋体','松石绿']]){
    const {projectNotes}=await call(i,'project_memory');check(projectNotes.includes(key)&&!projectNotes.includes(other),'project '+i);
  }
  for(let n=0;n<10;n++){
    const name='并发排版'+n;
    const additions=await all(i=>call(i,'remember',{name,value:'标题颜色'+i}));
    check(additions.filter(x=>x==='已保存').length===1,'unique create '+n);
    const previous=get(name).value;
    const edits=await all(i=>call(i,'remember',{name,previous,value:'标题格式'+i}));
    check(edits.filter(x=>x==='已保存').length===1,'unique update '+n);
    const value=get(name).value;
    const reads=await all(i=>call(i,'recall',{query:name}));
    check(reads.every(x=>x.preferences[0]?.value===value),'read '+n);
    const race=await all(i=>i===1?call(i,'forget',{name,previous:value}):call(i,'recall',{query:name}));
    check(race[1]==='已删除' && race.every((r,i)=>i===1||r.preferences.every(x=>x.value===value)),'race '+n);
    check((await all(i=>call(i,'recall',{query:name}))).every(r=>!r.preferences.length),'post-delete '+n);
  }
  console.log('five clients',checks,failures);
  db.exec('BEGIN IMMEDIATE');
  const waiting=call(2,'remember',{name:'锁等待',value:'列出提纲'});
  await delay(200);db.exec('COMMIT');
  check(await waiting==='已保存' && get('锁等待')?.value==='列出提纲','wait for lock');
  db.exec('BEGIN IMMEDIATE');
  try{check(await call(1,'remember',{name:'未完成写入',value:'标题靠右'})===null,'busy error')}
  finally{db.exec('ROLLBACK')}
  check(!get('未完成写入'),'rollback on busy');
  const fallback=new Client({name:'no-model',version:'1'});
  try{
    // No engine directory or module loader in this disposable service copy.
    await fallback.connect(new StdioClientTransport({command:process.execPath,args:[join(dir,'server.mjs')],env}));
    const r=await fallback.callTool({name:'recall',arguments:{query:'列出提纲'}});
    const data=JSON.parse(r.content[0].text);
    check(data.match==='keyword' && !!data.warning && data.preferences[0].name==='锁等待','no model fallback');
  }finally{await fallback.close()}
  const name='回复风格',value='回复尽量简洁';await call(1,'remember',{name,value});
  const row=get(name);const edit={action:'save',name,value,importance:5,updated:row.updated,until:Date.now()-1000};
  check(change(db,edit)===200 && change(db,edit)===409,'panel stale edit');
  check(!(await call(3,'recall',{query:name})).preferences.length,'expired read');
  hook('以后回复详细点');check(get(name).value===value && get(name).until<Date.now(),'expired revived by rule');
  check(await call(3,'forget',{name,previous:value})===null && !!get(name),'expired delete');
  db.prepare('DELETE FROM preferences WHERE name=?').run(name);
  await call(0,'remember',{name,value});
  const prev=get(name);change(db,{...edit,updated:prev.updated,until:null});
  hook('以后回复详细点');check(get(name).source==='verified' && get(name).value===value,'rule overwrote verified');
  check(snapshot(db).pending.some(r=>r.name===name && r.previous===value),'review correction');
  await call(1,'remember',{name:'排版',value:'正文首行缩进'});
  check(await call(1,'remember',{name:'存放要求',value:'文件不要存到C盘'})==='已保存','negative preference');
  for(const phrase of ['这一次只用紫色','不用记这个颜色','不保存这条要求','只在本周使用浅色','这一回选黑色']){
    const args={name:'临时范围'.slice(2)+phrase,value:phrase};
    check(await call(3,'remember',args)===null,'scope '+phrase);
  }
  const p={name:'工作汇报',value:'先列结论再写理由'};
  await call(1,'suggest_memory',p);const draft=snapshot(db).pending.find(r=>r.name===p.name);
  check(!get(p.name)&&!!draft,'draft invisible');
  check(change(db,{...edit,id:draft.id,name:p.name,updated:draft.updated,value:'这次只用绿色',until:null})===422,'panel temporary');
  if(existsSync(join(root,'models','model.onnx'))){
    const stale=await organizeOne(db,()=>{
      db.prepare('UPDATE preferences SET value=?,updated=?').run('改后内容',new Date().toISOString());
      return {topic:'办公',relation:'不同'};
    });check(stale==='stale','background edited during classification');
  }else console.log('Optional engine missing: classification race not exercised.');
  db.prepare(`INSERT INTO jobs(state,started) VALUES('pending',?)`).run(Date.now()-120000);
  check((await call(1,'memory_status')).jobs[0].state==='expired','status timeout');
  const run=spawn(process.execPath,[join(dir,'worker.mjs')],{env:process.env,stdio:['pipe','ignore','ignore'],windowsHide:true});
  const done=once(run,'exit');run.stdin.end(JSON.stringify({id:1}));
  await Promise.race([done,delay(1600)]);check(run.exitCode===0,'expired worker did not exit');
  if(run.exitCode===null)run.kill();await done;
  check(db.prepare('SELECT state FROM jobs WHERE id=1').get().state==='expired','worker reset expired');
  const original=get('排版');await clients[4].close();
  const child=spawn(process.execPath,['--input-type=module','-e',`import {openStore} from './store.mjs';const db=openStore();db.exec("BEGIN IMMEDIATE; UPDATE preferences SET value='未提交'");console.log('ready');setInterval(()=>{},1000)`],{cwd:dir,env:process.env,windowsHide:true});
  const died=once(child,'exit');try{await once(child.stdout,'data')}finally{child.kill();await died}
  await connect(4);check((await call(4,'recall',{query:'排版'})).preferences[0]?.value===original.value,'crash rollback');
  check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','sqlite');
  check(!db.prepare('PRAGMA foreign_key_check').all().length,'foreign keys');
}finally{await Promise.all(clients.map(c=>c.close()));db.close()}
console.log({checks,failures});assert.deepEqual(failures,[]);
