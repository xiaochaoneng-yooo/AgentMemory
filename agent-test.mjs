import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {openStore} from './store.mjs';
import {snapshot,change} from './panel.mjs';

process.env.AGENT_MEMORY_DEMO='1';
delete process.env.AGENT_MEMORY_EXTRACTOR;
delete process.env.AGENT_MEMORY_RULES_ONLY;
const db=openStore();
assert.equal(snapshot(db).memories.length+snapshot(db).pending.length,0,'演示库非空');
const clients=['writer','reader'].map(name=>new Client({name,version:'1'}));
async function call(name,args={},fail=false){
  const response=await clients[name==='recall'?1:0].callTool({name,arguments:args});
  assert.equal(!!response.isError,fail,name);return JSON.parse(response.content[0].text);
}
function hook(prompt){
  const r=spawnSync(process.execPath,[join(import.meta.dirname,'auto.mjs')],{encoding:'utf8',timeout:10000,
    input:JSON.stringify({hook_event_name:'UserPromptSubmit',prompt})});
  assert.equal(r.status,0);const result=JSON.parse(r.stdout);assert.ok(!result.systemMessage);
  return result.hookSpecificOutput?.additionalContext||'';
}
const approve=({id,name,value,updated,importance,until})=>change(db,{action:'save',id,name,value,updated,importance,until});
const name='汇报排版',value='汇报先列结论，复盘除外',revision='汇报先列结论，但复盘按时间顺序写';
try{
  for(const client of clients)await client.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs')],env:{AGENT_MEMORY_DEMO:'1'}}));
  assert.match(clients[0].getInstructions(),/suggest_memory/);
  const jobs=snapshot(db).jobs;
  assert.match(hook('我平时汇报喜欢先列结论。复盘除外。'),/新增待审核/);
  assert.match(hook('我平时汇报喜欢先列结论。'),/已有待审/);
  const automatic=snapshot(db).pending[0];
  assert.equal(automatic.source,'rule');assert.equal(automatic.value,'汇报先写结论，复盘除外');
  assert.equal((await call('recall',{query:'汇报'})).preferences.length,0);
  assert.equal(approve(automatic),200);
  assert.equal((await call('recall',{query:automatic.name})).preferences[0].value,automatic.value);
  assert.match(hook('我习惯汇报先说重点，再列数据。'),/更正待审核/);
  const correction=snapshot(db).pending[0];assert.equal(correction.previous,automatic.value);
  assert.equal(change(db,{action:'remove',id:correction.id,name:correction.name,updated:correction.updated}),200);
  assert.equal((await call('recall',{query:automatic.name})).preferences[0].value,automatic.value);
  await call('forget',{name:automatic.name,previous:automatic.value});
  assert.match(hook('我一般写汇报会先交代风险，再按优先级排三条建议。'),/suggest_memory/);
  for(const text of ['这次汇报先列结论','不要记住我喜欢先写结论','这个项目以后先列结论'])assert.doesNotMatch(hook(text),/suggest_memory/);
  assert.deepEqual(snapshot(db).jobs,jobs);
  await call('suggest_memory',{name,value:'本次列出结论'},true);
  await call('suggest_memory',{name,value});await call('suggest_memory',{name,value},true);
  assert.equal((await call('recall')).preferences.length,0);assert.ok(!hook(name).includes(value));
  const draft=snapshot(db).pending[0];assert.equal(draft.source,'agent');assert.equal(approve(draft),200);
  assert.equal((await call('recall')).preferences[0].value,value);
  const update={name,value:revision,previous:value};
  await call('suggest_memory',{...update,previous:'过时内容'},true);
  await call('suggest_memory',update);
  const edit=snapshot(db).pending[0];assert.equal(edit.previous,value);
  assert.equal((await call('recall')).preferences[0].value,value);
  assert.equal(approve(edit),200);assert.equal(approve(edit),409);
  assert.equal((await call('recall',{query:'汇报排版'})).preferences[0].value,revision);
  await call('suggest_memory',{name,value,previous:revision});const stale=snapshot(db).pending[0];
  await call('remember',{name,value:'先列摘要',previous:revision});assert.equal(approve(stale),409);
  assert.equal(snapshot(db).pending.length,0);
  console.log('通过：默认不使用 4B 提炼、会话提炼提示、双 MCP 客户端提议与审批、更正保留原值、冲突拦截。');
}finally{for(const client of clients)await client.close();db.exec('DELETE FROM drafts; DELETE FROM preferences');db.close();}
