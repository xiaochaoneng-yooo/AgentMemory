import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {openStore} from './store.mjs';
import {change,snapshot,preview,review} from './panel.mjs';
import {matches} from './semantic.mjs';

process.env.AGENT_MEMORY_DEMO='1';
process.env.AGENT_MEMORY_EXTRACTOR='local';
delete process.env.AGENT_MEMORY_SYNC;
delete process.env.AGENT_MEMORY_RULES_ONLY;
const db=openStore();
assert.equal(snapshot(db).memories.length,0,'演示库非空');
const client=new Client({name:'approval-test',version:'1'});
const hook=prompt=>{
  const p=spawnSync(process.execPath,[join(import.meta.dirname,'auto.mjs')],{encoding:'utf8',timeout:35000,
    input:JSON.stringify({prompt,session_id:'fictional-reports',hook_event_name:'UserPromptSubmit'})});
  assert.equal(p.status,0);
  const result=JSON.parse(p.stdout);assert.ok(!result.systemMessage,result.systemMessage);
  return result.hookSpecificOutput?.additionalContext||'';
};
const recall=async(query='')=>{
  const result=await client.callTool({name:'recall',arguments:{query,detail:true}});
  assert.ok(!result.isError);return JSON.parse(result.content[0].text).preferences;
};
async function remember(text){
  const id=Number(hook(text).match(/任务 (\d+)/)?.[1]);assert.ok(id);
  for(let i=0;i<360;i++){
    const {state}=db.prepare('SELECT state FROM jobs WHERE id=?').get(id);
    if(state==='review'){
      const {id,name,value,updated,source}=snapshot(db).pending[0];
      assert.equal(source,'model');assert.ok(!(await recall()).some(r=>r.name===name));
      const result=await review(db,{id,name,value,updated,action:'save',importance:3,until:null});
      assert.equal(result.status,200);assert.ok(!result.warning);return;
    }
    assert.ok(['pending','running'].includes(state),state);await delay(200);
  }
  assert.fail('归纳超时');
}
const edit=({id,name,value,updated},until=null)=>change(db,{action:'save',id,name,value,updated,importance:5,until});
try{
  await client.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs')],env:{AGENT_MEMORY_DEMO:'1'}}));
  await remember('我做周报时习惯先写结论，再列具体数据。');
  await remember('我写调研报告时也喜欢先写结论，再展开分析过程。');
  const {pending}=snapshot(db);assert.equal(pending.length,1);
  const p=pending[0];assert.match(p.value,/周报/);assert.match(p.value,/调研/);assert.match(p.value,/结论/);
  console.log('本地模型待确认：',p.value);
  assert.equal((await recall()).length,2);
  assert.ok(!(await recall(p.name)).some(r=>r.name===p.name));
  assert.ok(!hook('请说说'+p.name).includes(p.value));
  assert.equal(edit(p),200);assert.equal(edit(p),409);
  const approved=(await recall()).find(r=>r.name===p.name);
  assert.equal(approved.confidence,100);assert.equal(approved.importance,5);
  assert.equal(edit(approved,Date.now()-2000),200);assert.equal(edit(approved),409);
  assert.ok(!(await recall(p.name)).some(r=>r.name===p.name));
  assert.ok(!(await matches(db,p.value)).some(r=>r.name===p.name));
  assert.ok(!hook('聊聊'+p.name).includes(p.value));
  hook('以后回复简洁点');
  const draft=snapshot(db).pending.find(r=>r.name==='回复风格');assert.equal(draft.source,'rule');
  assert.equal(edit(draft),200);
  const rule=(await recall()).find(r=>r.name==='回复风格');assert.equal(rule.confidence,100);
  assert.equal(edit(rule,Date.now()-1000),200);assert.ok(!hook('你好').includes('简洁'));
  const sim=preview();
  for(const {id,name,updated} of snapshot(sim).pending)assert.equal(change(sim,{id,name,updated,action:'remove'}),200);
  assert.equal(snapshot(sim).pending.length,0);assert.equal(snapshot(sim).memories.length,6);sim.close();
  const sim2=preview();sim2.prepare('DELETE FROM preferences WHERE name=?').run('周报结构');
  assert.equal(sim2.prepare('SELECT count(*) n FROM proposals').get().n,0);sim2.close();
  console.log('通过：跨轮归纳、确认前不可见、确认后跨进程可见、评分、旧版本拦截、过期、拒绝与依据删除。');
}finally{await client.close();db.exec('DELETE FROM preferences');db.close();}
