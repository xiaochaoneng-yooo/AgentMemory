import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {z} from 'zod';
import {openStore,initStore,write,mark} from './store.mjs';
import {blocked} from './semantic.mjs';

const identity={name:z.string().trim().min(1).max(40),updated:z.string(),id:z.union([z.number().int().positive(),z.string().regex(/^agent:[1-9]\d*$/)]).optional()};
const request=z.union([
  z.strictObject({...identity,action:z.literal('remove')}),
  z.strictObject({...identity,action:z.literal('save'),value:z.string().trim().min(1).max(240),
    importance:z.number().int().min(1).max(5),until:z.number().int().min(0).max(8640000000000000).nullable()})
]);
export function change(db,input){
  const {action,id,name,value,importance,until,updated}=request.parse(input);
  return write(db,()=>{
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
    const now=new Date(Math.max(Date.now(),Date.parse(updated)+1)).toISOString();
    if(id && !row.base){
      if(!db.prepare('INSERT OR IGNORE INTO preferences VALUES(?,?,?)').run(name,value,now).changes)return 409;
    }else db.prepare('UPDATE preferences SET value=?,updated=? WHERE name=?').run(value,now,name);
    mark(db,name,'verified',importance,until);
    return 200;
  });
}

export function snapshot(db,mode){
  const memories=db.prepare('SELECT * FROM memory_list ORDER BY importance DESC,updated DESC').all();
  const pending=db.prepare('SELECT * FROM waiting ORDER BY id DESC').all();
  for(const p of pending){
    p.until=p.deadline===9000000000000000?null:p.deadline;
    p.confidence=40;p.importance=3;p.source='summary';
  }
  pending.unshift(...db.prepare('SELECT * FROM agent_waiting ORDER BY updated DESC').all());
  const jobs=db.prepare('SELECT id,state,started FROM jobs ORDER BY id DESC LIMIT 10').all();
  for(const job of jobs)if(['pending','running'].includes(job.state)&&Date.now()-job.started>90000)job.state='expired';
  return {mode,memories,pending,jobs};
}

export function serve(db,mode){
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
      if(req.method==='GET')return send(200,snapshot(db,mode));
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return send(403);
      let body='';req.setEncoding('utf8');
      for await(const chunk of req){body+=chunk;if(body.length>4096)return send(413);}
      return send(change(db,JSON.parse(body)));
    }catch(err){send(err instanceof z.ZodError || err instanceof SyntaxError?400:500);}
  });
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
