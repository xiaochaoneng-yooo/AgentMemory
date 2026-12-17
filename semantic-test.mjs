import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {openStore} from './store.mjs';
import {snapshot,change as approve} from './panel.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

process.env.AGENT_MEMORY_DEMO='1';
process.env.AGENT_MEMORY_EXTRACTOR='local';
delete process.env.AGENT_MEMORY_SYNC;
const db=openStore();
const rows=()=>db.prepare('SELECT * FROM preferences ORDER BY name').all();
assert.equal(rows().length,0,'演示库非空，不进行写入');
const client=new Client({name:'semantic-test',version:'1'});
const call=(prompt,session_id='synthetic-travel',noFocus=false)=>{
  const start=Date.now();
  const p=spawnSync(process.execPath,[join(import.meta.dirname,'auto.mjs')],{input:JSON.stringify({hook_event_name:'UserPromptSubmit',prompt,session_id}),encoding:'utf8',timeout:33500});
  assert.equal(p.status,0);
  const result=JSON.parse(p.stdout);
  if(noFocus) assert.match(result.systemMessage,/没有可确认/);
  else assert.ok(!result.systemMessage,result.systemMessage);
  const context=result.hookSpecificOutput?.additionalContext||'';
  console.log(prompt,Math.round((Date.now()-start)/100)/10+'s',context.split('\n').slice(1).join(' '));
  return context;
};
async function waitFor(context,expected='review'){
  const id=Number(context.match(/任务 (\d+)/)?.[1]);
  assert.ok(id);
  for(let i=0;i<180;i++){
    const r=await client.callTool({name:'memory_status',arguments:{id}});
    const state=JSON.parse(r.content[0].text).jobs[0].state;
    if(!['pending','running'].includes(state)) {
      assert.equal(state,expected);
      if(state==='review'){
        const {id,name,value,updated,previous,source}=snapshot(db).pending[0];
        assert.equal(source,'model');assert.equal(rows().find(r=>r.name===name)?.value,previous??undefined);
        assert.equal(approve(db,{id,name,value,updated,action:'save',importance:3,until:null}),200);
      }
      return;
    }
    await delay(200);
  }
  assert.fail('后台任务超时');
}
try {
  await client.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs')],env:{AGENT_MEMORY_DEMO:'1'}}));
  await waitFor(call('我平时出门旅行订酒店，最看重隔音好，离景点远一点没关系。'));
  const before=rows();
  assert.equal(before.length,1);
  assert.match(before[0].value,/隔音/);
  const query='度假住哪儿能睡得安静些？';
  assert.match(call(query),/隔音/);
  const reply=await client.callTool({name:'recall',arguments:{query}});
  const hit=JSON.parse(reply.content[0].text);
  assert.equal(hit.match,'semantic');
  assert.equal(hit.preferences[0].value,before[0].value);
  assert.equal(call('帮我做一张海报'),'');
  for(const prompt of ['这次订酒店要住市中心','以后这个项目用黑色封面','比如我以后订酒店喜欢靠近车站','不要记住我爱喝茶','我喜欢把密码记在手帐里'])call(prompt);
  assert.deepEqual(rows(),before);
  const change='刚才那条改为优先考虑交通便利，不再优先考虑隔音。';
  call(change,'another-session',true);
  await waitFor(call(change));
  assert.equal(rows().length,1);
  assert.match(rows()[0].value,/交通/);
  const {name,value}=rows()[0];
  const late=call('刚才那条改为订酒店优先考虑早餐丰富，不再优先考虑交通。');
  const deleted=await client.callTool({name:'forget',arguments:{name,previous:value}});
  assert.ok(!deleted.isError);
  await waitFor(late,'stale');
  assert.equal(db.prepare('SELECT count(*) n FROM embeddings').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM focus').get().n,0);
  assert.equal(call(query),'');
  assert.equal(rows().length,0);
  console.log('通过：真实本地模型提取、跨进程语义召回、MCP 查询、纠正、过滤与删除。');
} finally {
  await client.close();
  db.exec('DELETE FROM preferences');
  db.close();
}
