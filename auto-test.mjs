import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { openStore } from './store.mjs';
import { snapshot,change } from './panel.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

process.env.AGENT_MEMORY_DEMO='1';
const db=openStore();
const client=new Client({name:'demo-peer',version:'1'});
const call=(prompt,hook_event_name='UserPromptSubmit')=>{
  const p=spawnSync(process.execPath,[join(import.meta.dirname,'auto.mjs')],{
    input:JSON.stringify({prompt,hook_event_name}), encoding:'utf8',timeout:5000
  });
  assert.equal(p.status,0);
  const r=JSON.parse(p.stdout);
  assert.ok(!r.systemMessage);
  return r.hookSpecificOutput?.additionalContext||'';
};
const peer=async(name,args)=>{
  const result=await client.callTool({name,arguments:args});
  assert.ok(!result.isError);
  return JSON.parse(result.content[0].text);
};
const rows=()=>db.prepare('SELECT * FROM preferences ORDER BY name').all();
const cases=[['以后角色定妆图都要带身高尺。','人物资产图需要身高标尺'],['以后字幕直接导出','字幕直接导出'],['我喜欢用中文回答','用中文回复'],['以后回复简洁点','回复尽量简洁'],['以后文件优先放在非C盘','文件优先存放在非C盘'],['以后人物资产图要多角度','人物资产图采用多角度'],['今后生成视频不用后期','视频生成默认不使用后期制作'],['以后不要擅自删减细节','保留原有细节']];
assert.equal(rows().length+snapshot(db).pending.length,0,'演示库非空，为保护已有数据暂停测试');
function approveRules(){
  for(const {id,name,value,updated,source} of snapshot(db).pending){
    assert.equal(source,'rule');
    assert.equal(change(db,{id,name,value,updated,action:'save',importance:3,until:null}),200);
  }
}
try {
  await client.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs')],env:{AGENT_MEMORY_DEMO:'1'}}));
  for (const [phrase,value] of cases){
    assert.match(call(phrase),/新增待审核/);
    assert.ok(snapshot(db).pending.some(r=>r.value.includes(value)),phrase);
  }
  assert.equal(rows().length,0);
  assert.equal((await peer('recall',{})).preferences.length,0);
  approveRules();
  assert.equal(rows().length,cases.length);
  assert.match(call('做张人物设定图'),/需要身高标尺/);
  assert.doesNotMatch(call('帮我导出字幕'),/身高标尺/);
  console.log('通过：8 类长期偏好自动提取，换个说法仍能带回人物标尺要求。');
  const before=rows();
  for(const msg of ['这次回复详细点','这个项目以后用英文回答','例如：以后用英文回复','以后回复详细点？','以后回复详细点。别记住','以后用英文回复。密码','以后用英文回复【演示】','回复简短点','以后用英文回复。以后用中文回复。','以后回复简洁点']) call(msg);
  assert.equal(call('以后用英文回复','Stop'),'');
  assert.equal(call('不要使用记忆，帮我生成角色图'),'');
  assert.deepEqual(rows(),before);
  assert.equal(db.prepare('SELECT count(*) n FROM drafts').get().n,0);
  console.log('通过：临时要求、项目限定、引用、敏感内容和重复偏好样例均未改库。');
  call('以后回复详细点');
  assert.equal((await peer('recall',{query:'回复风格'})).preferences[0].value,'回复尽量简洁');
  approveRules();
  assert.equal((await peer('recall',{query:'回复风格'})).preferences[0].value,'回复尽量详细');
  await peer('forget',{name:'回复风格',previous:'回复尽量详细'});
  assert.doesNotMatch(call('早上好'),/回复尽量详细/);
  await peer('remember',{name:'插画配色',value:'雾蓝色'});
  assert.match(call('看看插画配色'),/雾蓝色/);
  console.log('通过：另一客户端读到更正，删除后不再召回；其新增的插画配色也能自动带回。');
} finally {
  await client.close();
  db.exec('DELETE FROM preferences');
  assert.equal(rows().length,0);
  db.close();
}
