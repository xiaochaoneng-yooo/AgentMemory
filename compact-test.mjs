import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {once} from 'node:events';
import {openStore,touch} from './store.mjs';
import {snapshot,change,qualityCheck} from './panel.mjs';
import {organizeOne,startIdle} from './organize.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

process.env.AGENT_MEMORY_DEMO='1';
delete process.env.AGENT_MEMORY_RULES_ONLY;
delete process.env.AGENT_MEMORY_EXTRACTOR;
const db=openStore();
assert.equal(db.prepare('SELECT count(*) n FROM preferences').get().n,0,'演示库非空');
const client=new Client({name:'compact-test',version:'1'});
const lite=new Client({name:'single-tool-test',version:'1'});
async function memory(action,args={},reject=false){
  const result=await lite.callTool({name:'memory',arguments:{action,...args}});
  assert.equal(!!result.isError,reject,action);
  if(!reject)return JSON.parse(result.content[0].text);
}
const call=async(name,args={})=>{
  const result=await client.callTool({name,arguments:args});assert.ok(!result.isError);
  return JSON.parse(result.content[0].text);
};
const hook=(prompt,session_id='fiction',cwd='studio')=>{
  const r=spawnSync(process.execPath,[join(import.meta.dirname,'auto.mjs')],{encoding:'utf8',timeout:9000,
    input:JSON.stringify({hook_event_name:'UserPromptSubmit',prompt,session_id,cwd})});
  assert.equal(r.status,0);const result=JSON.parse(r.stdout);assert.ok(!result.systemMessage);
  return result.hookSpecificOutput?.additionalContext||'';
};
const clear=()=>db.exec('DELETE FROM preferences');
try{
  await client.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs'),join(import.meta.dirname,'fixtures','compact')],env:{AGENT_MEMORY_DEMO:'1'}}));
  await lite.connect(new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'server.mjs'),'--compact'],env:{AGENT_MEMORY_DEMO:'1'}}));
  const tools=(await lite.listTools()).tools;
  assert.deepEqual(tools.map(t=>t.name),['memory']);assert.equal(tools[0].annotations.destructiveHint,true);
  await memory('project_memory',{},true);await memory('recall',{limit:21},true);
  await memory('recall',{value:'多余参数'},true);await memory('remember',{name:'无正文'},true);
  await memory('remember',{name:'虚构内容',value:'密码字段'},true);
  const report=qualityCheck();assert.equal(report.error,undefined);assert.deepEqual(report.failed,[]);
  for(const value of ['仅此项目使用粉色','这次只用绿色','不要记住此条','我喜欢早上写周报，这条不要写进记忆','别把这段话存入记忆库','别自动记录我的偏好']){
    const args={name:'范围限制',value};
    for(const action of ['remember','suggest_memory']){
      await memory(action,args,true);
      const result=await client.callTool({name:action,arguments:args});assert.ok(result.isError);
    }
    assert.equal(db.prepare('SELECT count(*) n FROM preferences WHERE name=?').get(args.name).n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM drafts WHERE name=?').get(args.name).n,0);
  }
  assert.deepEqual(await memory('memory_status'),await call('memory_status'));
  await memory('remember',{name:'汇报',value:'汇报先写结论，复盘除外'});
  await memory('remember',{name:'补充要求',value:'汇报和演示需附日期'});
  await memory('suggest_memory',{name:'结论',value:'汇报先列出结论，复盘除外。'},true);
  await memory('suggest_memory',{name:'例外测试',value:'汇报先列出结论'});
  await memory('suggest_memory',{name:'相反要求',value:'汇报不要先写结论，复盘除外'});
  const audit=snapshot(db);assert.equal(audit.pending.find(r=>r.name==='相反要求').relation,'冲突');
  for(const {id,name,updated} of audit.pending)assert.equal(change(db,{id,name,updated,action:'remove'}),200);
  assert.equal(db.prepare('SELECT count(*) n FROM draft_info').get().n,0);
  assert.equal((await memory('recall',{query:'汇报'})).preferences.length,1);
  await memory('recall');assert.equal(snapshot(db).memories.find(r=>r.name==='汇报').hits,1);
  assert.equal(snapshot(db).memories.find(r=>r.name==='补充要求').hits,0);
  clear();assert.equal(db.prepare('SELECT count(*) n FROM recall_stats').get().n,0);
  const excerpt=await call('project_memory',{query:'分镜'});
  assert.match(excerpt.projectNotes,/换场先交代空间关系；连续动作除外。/);
  assert.doesNotMatch(excerpt.projectNotes,/钢琴|版本号/);
  const full=await call('project_memory',{full:true});assert.match(full.projectNotes,/钢琴/);assert.doesNotMatch(full.projectNotes,/密码/);
  assert.equal((await call('project_memory',{query:'无关话题'})).projectNotes,'');
  const name='插画配色',value='优先使用雾蓝色，夜景除外';
  await memory('remember',{name,value});
  await memory('forget',{name},true);await memory('forget',{name,previous:'过期值'},true);
  await memory('remember',{name,value:'浅绿',previous:'过期值'},true);
  await memory('suggest_memory',{name,value:'建议改成红色',previous:value});
  assert.equal(db.prepare('SELECT count(*) n FROM drafts WHERE name=?').get(name).n,1);
  assert.equal((await call('recall',{query:name})).preferences[0].value,value);
  const text='看看插画配色';
  assert.match(hook(text),/夜景除外/);assert.equal(hook(text),'');
  const seen=snapshot(db).memories[0];assert.equal(seen.via,'hook');assert.equal(seen.hits,2);
  assert.match(hook(text,'second'),/夜景除外/);assert.match(hook(text,'fiction','other'),/夜景除外/);
  assert.match(hook('重新加载插画配色'),/夜景除外/);
  db.exec('UPDATE delivered SET sent=0');assert.match(hook(text),/夜景除外/);
  await call('remember',{name,previous:value,value:'优先浅绿，夜景除外'});
  assert.equal(snapshot(db).memories[0].hits,0);
  assert.match(hook(text),/浅绿/);assert.equal(hook(text),'');
  await memory('forget',{name,previous:'优先浅绿，夜景除外'});
  assert.equal((await call('recall')).preferences.length,0);
  for(const [n,v] of [[name,value],['插画背景','背景留白，避免堆放杂物'],['插画光线','优先柔和的自然光'],
    ['插画构图','主体靠左，右侧预留标题位置'],['插画质感','保留纸张纹理和淡淡笔触']])await memory('remember',{name:n,value:v});
  for(const query of ['计算七乘以八','查一下明天的天气','给这段短片选背景音乐','帮我写一个排序算法']){
    assert.equal(hook(query,query),'',query);assert.deepEqual((await memory('recall',{query})).preferences,[]);
  }
  assert.match(hook('这幅画应该用哪种色调','color'),/雾蓝色/);
  assert.equal(hook(text,'focus').split('\n').length,2);
  const many='插画配色 插画背景 插画光线 插画构图 插画质感';
  assert.equal(hook(many,'many').split('\n').length,4);assert.equal(hook(many,'many'),'');
  assert.equal((await memory('recall',{query:'插画'})).preferences.length,3);
  assert.equal((await memory('recall',{query:'插画',limit:5})).preferences.length,5);
  assert.equal((await memory('recall',{query:'插画配色'})).preferences.length,1);
  await memory('remember',{name:'配乐选择',value:'视频配乐不要人声'});
  const combined='插画配色和背景音乐';
  const both=hook(combined,'mixed');assert.match(both,/雾蓝色/);assert.match(both,/不要人声/);
  for(const query of [combined,'短片音乐']){
    const rows=await memory('recall',{query});assert.deepEqual(rows,await call('recall',{query}));
    assert.ok(rows.preferences.some(r=>r.name==='配乐选择'));
    if(query===combined)assert.ok(rows.preferences.some(r=>r.name==='插画配色'));
  }
  for(const [n,v] of [['人物身高标尺','人物资产图需要身高标尺'],['人物视角','人物资产图采用多角度'],
    ['文件存放','文件优先存放在G盘'],['字幕导出','字幕直接导出']])await memory('remember',{name:n,value:v});
  assert.equal(hook('人物设定图保存文件','changed').split('\n').length,4);
  const more='人物设定图保存文件，顺便导出字幕';
  assert.match(hook(more,'changed'),/字幕直接导出/);assert.equal(hook(more,'changed'),'');
  const ask='我的插画配色偏好是什么？';
  for(let i=0;i<2;i++){
    const answer=hook(ask,'explicit');assert.match(answer,/雾蓝色/);assert.doesNotMatch(answer,/人物|字幕|文件存放/);
  }
  console.log('通过：项目和临时内容拦截、混合主题、同义配乐、跨轮新增偏好、明确追问。');
  console.log('通过：单工具五项操作、严格参数与原值保护、未审不共享、无关查询过滤、语义换说法及三条上限。');
  clear();assert.equal(db.prepare('SELECT count(*) n FROM delivered').get().n,0);
  assert.match(hook('以后回复简洁点'),/新增待审核/);assert.equal(hook('你好'),'');
  assert.match(hook('以后回复详细点'),/已有待审/);
  assert.equal(db.prepare('SELECT value FROM drafts').get().value,'回复尽量简洁');
  assert.equal((await memory('recall')).preferences.length,0);db.exec('DELETE FROM drafts');clear();
  const insert=db.prepare('INSERT INTO preferences VALUES(?,?,?)');
  for(let i=0;i<6;i++)insert.run('虚构主题'+i,'保留第'+i+'条说明，附录除外',new Date(1000+i).toISOString());
  const page=await call('recall');assert.equal(page.preferences.length,3);assert.equal(page.next,3);
  const extra=await memory('recall',{offset:page.next});assert.equal(extra.preferences.length,3);assert.equal(extra.next,null);
  assert.equal(new Set([...page.preferences,...extra.preferences].map(r=>r.name)).size,6);
  const detail=await call('recall',{detail:true});assert.ok(detail.preferences.every(r=>r.updated&&r.confidence));
  assert.deepEqual(page.preferences,detail.preferences.map(({name,value})=>({name,value})));
  clear();
  insert.run('背景配乐','视频配乐不要人声','1');insert.run('配乐选择','视频配乐必须有人声','2');
  const before=await call('recall');touch(db);assert.equal(startIdle(db),undefined);
  db.exec('UPDATE upkeep SET lastUse=0,nextRun=0');
  const child=startIdle(db);assert.ok(child);assert.equal(startIdle(db),undefined);
  child.ref();const [exit]=await once(child,'exit');assert.equal(exit,0);
  if(!db.prepare('SELECT 1 FROM tags').get()){
    console.log('显卡忙，后台已跳过，改为独立验证分类。');await organizeOne(db);
  }
  const label=(await call('recall',{detail:true})).preferences.find(r=>r.name==='配乐选择');
  assert.equal(label.topic,'配乐');assert.equal(label.relation,'冲突');
  assert.deepEqual(await call('recall'),before);
  db.prepare('DELETE FROM preferences WHERE name=?').run('背景配乐');
  assert.equal(db.prepare('SELECT count(*) n FROM tags').get().n,0);
  await assert.rejects(organizeOne(db,()=>{throw Error('offline');}),/offline/);
  assert.equal((await call('recall',{query:'配乐选择'})).preferences[0].value,'视频配乐必须有人声');
  assert.equal(await organizeOne(db,()=>{clear();return {topic:'其他',relation:'不同'};}),'stale');
  assert.equal(db.prepare('SELECT count(*) n FROM tags').get().n,0);
  console.log('通过：原文按需读取、同会话去重、跨目录隔离、改后重发、精简分页、4B 分类及冲突初筛、失败与迟到保护。');
}finally{await lite.close();await client.close();clear();db.close();}
