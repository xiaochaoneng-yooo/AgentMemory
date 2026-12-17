import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {openStore,memoryParts} from './store.mjs';
import {snapshot,change,serve} from './panel.mjs';
import {onPrompt} from './auto.mjs';
import {matches} from './semantic.mjs';

process.env.AGENT_MEMORY_DEMO='1';
const db=openStore();
for(const table of ['preferences','drafts','proposals'])assert.equal(db.prepare(`SELECT count(*) n FROM ${table}`).get().n,0,'需要空演示库');
assert.equal(db.prepare("SELECT count(*) n FROM jobs WHERE state IN ('pending','running')").get().n,0,'演示库仍有后台任务');
const clients=[];
async function connect(compact){
  const c=new Client({name:'memory-size-check',version:'1'});
  clients.push(c);
  await c.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs'),...(compact?['--compact']:[])],env:{AGENT_MEMORY_DEMO:'1',AGENT_MEMORY_ORGANIZE:'0'}}));
  await c.listTools();
  return async(action,args,error=false)=>{
    const r=await c.callTool({name:compact?'memory':action,arguments:compact?{action,...args}:args});
    assert.equal(!!r.isError,error,`${action}: ${r.content[0].text.slice(0,100)}`);
    return error?r.content[0].text:JSON.parse(r.content[0].text);
  };
}
const name='虚构长偏好';
const text=n=>'蓝'.repeat(n-1)+'终';
const panel=serve(db,'长度测试');
try{
  panel.listen(0,'127.0.0.1');await once(panel,'listening');
  const origin=`http://127.0.0.1:${panel.address().port}`;
  const post=async body=>(await fetch(origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json','x-memory-panel':'1'},body:JSON.stringify(body)})).status;
  const lite=await connect(true),full=await connect(false);
  const read=async(client=full,query=name,detail=false)=>(await client('recall',{query,detail})).preferences;
  const edit=({name,updated,id,value})=>({name,updated,id,value,action:'save',importance:4,until:null});
  for(const value of [text(999),text(1000),text(1001),'甲'.repeat(650)+'。'+'乙'.repeat(480),'𠀀'.repeat(1001),text(10000)]){
    const parts=memoryParts(value);
    assert.equal(parts.join(''),value);
    assert.ok(parts.every(s=>s.isWellFormed()&&Array.from(s).length<=1000));
    if(value.includes('。'))assert.ok(parts[0].endsWith('。'));
  }
  for(const n of [180,181,224,240,241,999,1000,1001,3201,10000]){
    const value=text(n);
    const result=await lite('remember',{name,value});
    if(n>1000)assert.match(result,/段/);else assert.equal(result,'已保存');
    const [item]=await read(full,name,true);assert.equal(item.value,value);
    if(n>1000)assert.deepEqual(item.parts,memoryParts(value));else assert.ok(!item.parts);
    await full('forget',{name,previous:value});
    await full('suggest_memory',{name,value});assert.deepEqual(await read(lite),[]);
    const draft=snapshot(db).pending[0];assert.equal(draft.value,value);
    assert.equal(await post(edit(draft)),200);
    assert.equal((await read(lite))[0].value,value);
    await lite('forget',{name,previous:value});
  }
  console.log('PASS: both MCP modes, 10 boundaries, ordered parts, approval, full-value deletion');
  for(const action of ['remember','suggest_memory'])for(const call of [lite,full]){
    const error=await call(action,{name,value:text(10001)},true);assert.match(error,/10000/);
    for(const bad of ['甲'.repeat(999)+'密钥','蓝'.repeat(1100)+'不要记住','甲'.repeat(999)+'\0乙'])await call(action,{name,value:bad},true);
  }
  assert.deepEqual(snapshot(db).pending,[]);assert.deepEqual(await read(),[]);
  const original='蓝'.repeat(1000)+'订酒店时优先选择隔音好的房间，白天休息除外。';
  await full('remember',{name,value:original});
  assert.equal((await read(lite,'隔音'))[0].value,original);
  const query='订酒店时优先选择隔音好的房间，白天休息除外。';
  const [cold]=await matches(db,query),[warm]=await matches(db,query);
  assert.ok(cold.score>0.8,`tail score ${cold.score}`);assert.equal(warm.score,cold.score);
  const res=await onPrompt({prompt:name,session_id:'test'},db);
  assert.deepEqual(JSON.parse(res.hookSpecificOutput.additionalContext.split('\n').at(-1)),[name,memoryParts(original)]);
  const next='𠀀'.repeat(1000)+'保留条件，复盘除外。';
  await lite('suggest_memory',{name,previous:original,value:next});assert.equal((await read())[0].value,original);
  const draft=snapshot(db).pending[0];assert.equal(await post(edit(draft)),200);assert.equal(await post(edit(draft)),409);
  assert.equal(db.prepare('SELECT count(*) n FROM embeddings').get().n,0);
  await full('remember',{name,previous:original,value:'禁止覆盖原文'},true);
  await lite('forget',{name,previous:original},true);
  assert.equal((await read())[0].value,next);
  const current=edit(snapshot(db).memories[0]);
  assert.equal(await post({...current,value:text(10001)}),400);
  assert.equal(await post({...current,value:text(5001)}),200);
  assert.equal((await read())[0].value,text(5001));
  await lite('remember',{name,previous:text(5001),value:'保留短偏好'});
  assert.deepEqual(await read(),[{name,value:'保留短偏好'}]);
  await full('suggest_memory',{name,previous:'保留短偏好',value:text(2300)});
  const pending=snapshot(db).pending[0];
  assert.equal(change(db,{action:'remove',name,id:pending.id,updated:pending.updated}),200);
  assert.equal((await read())[0].value,'保留短偏好');
  await lite('forget',{name,previous:'保留短偏好'});
  assert.deepEqual(await read(),[]);assert.deepEqual(snapshot(db).pending,[]);
  console.log('PASS: full-text safeguards, semantic tail + cache, hook, stale updates, HTTP panel, rejection, no leftovers');
}finally{
  for(const client of clients)await client.close();
  panel.close();
  db.prepare('DELETE FROM drafts WHERE name=?').run(name);
  db.prepare('DELETE FROM preferences WHERE name=?').run(name);
  db.close();
}
