import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as nextTick } from 'node:timers/promises';
import { initStore, mark } from './store.mjs';
import { onPrompt,finishReview } from './auto.mjs';
import { queueDraft } from './semantic.mjs';

const db=new DatabaseSync(':memory:');
const capture=new DatabaseSync(':memory:');initStore(capture);
const extract=async(prompt,session_id='A')=>(await onPrompt({prompt,session_id,cwd:'fixture'},capture)).hookSpecificOutput?.additionalContext??'';
const drafts=()=>capture.prepare('SELECT name,value FROM drafts ORDER BY id').all();
const examples=[
  ['我习惯汇报先写结论，复盘除外。','汇报先写结论，复盘除外'],
  ['我已经说过很多次了，不要擅自删减细节。','保留原有细节，不擅自删减'],
  ['每次修复Bug都要先复现，再做回归测试。','修复缺陷时先复现问题，再做回归测试'],
  ['我平时订机票优先直飞。','订机票时优先选直飞'],
  ['以后周报都先写结论，再列数据。','周报先写结论，再列数据'],
  ['我以后视频都不要加背景音乐','视频不使用背景音乐'],
  ['以后用中文回复，英文回复除外。','用中文回复，英文回复除外'],
  ['我一般写月报先讲重点，再讲原因。','月报先写重点，再列原因'],
  ['每回做短片禁止添加水印。','短片禁止使用水印']
];
for(const [prompt,expected] of examples){
  assert.match(await extract(prompt),/新增待审核/,prompt);
  assert.equal(drafts().at(-1).value,expected);
}
assert.match(await extract('我通常选航班首选直飞','B'),/已有待审/);
assert.equal(await extract('周报结构','B'),'');
assert.equal(await extract('可以','B'),'');
for(const prompt of ['这个项目以后周报都先写结论','我这次汇报先写结论','不要记录，以后周报先写结论',
  '别把这段话存入记忆库，我习惯汇报先写结论','翻译：以后周报先写结论','例如：以后周报先写结论',
  '我习惯汇报先写结论吗？','以后视频不要加水印，密码示例','自动提炼功能看起来没有运行',
  '我习惯汇报先写结论，仅用于这份文件','测试用例：以后周报先写结论','不要使用记忆，每次周报先列数据'])
  assert.equal(await extract(prompt),'',prompt);
for(const prompt of ['每次提交前都跑单元测试和回归测试','我一直习惯先核对数字的来源，再决定保留哪些内容。',
  '我一般把风险按严重性排序，财务材料除外','以后汇报先写结论，除非我让你展开过程。'])
  assert.match(await extract(prompt),/suggest_memory/,prompt);
assert.equal(drafts().length,examples.length);
assert.equal(capture.prepare('SELECT count(*) n FROM active').get().n,0);
assert.equal(capture.prepare('SELECT count(*) n FROM jobs').get().n,0);
await nextTick();capture.close();
console.log('通过：自动摘要、反复纠正、例外保留、跨会话查重、拒记与复杂偏好提示。');
initStore(db);
const send=async(prompt,session_id='one',cwd='A')=>{
  const result=await onPrompt({prompt,session_id,cwd},db);
  assert.equal(result.systemMessage,undefined);
  return result.hookSpecificOutput?.additionalContext??'';
};
const insert=db.prepare('INSERT INTO preferences VALUES(?,?,?)');
insert.run('回复语言','用中文回复','1');
insert.run('插画配色','插画优先雾蓝色','2');
assert.equal(await send('不要使用记忆，看看插画配色'),'');
assert.match(await send('好'),/用中文回复/);
assert.equal(await send('继续执行'),'');
assert.match(await send('继续帮我画一幅插画'),/雾蓝色/);
assert.equal(await send('插画配色'),'');
assert.match(await send('行','one','B'),/用中文回复/);
assert.match(await send('可以','two'),/用中文回复/);
await nextTick();
assert.ok(db.prepare('SELECT lastUse FROM upkeep').get().lastUse>0);
db.exec("CREATE TEMP TRIGGER fail_draft BEFORE INSERT ON drafts BEGIN SELECT RAISE(ABORT,'simulated failure'); END");
await assert.rejects(send('以后字幕直接导出'),/simulated failure/);
assert.ok(!db.isTransaction);
db.exec('DROP TRIGGER fail_draft');
assert.match(await send('以后字幕直接导出'),/新增待审核/);
assert.equal(db.prepare('SELECT count(*) n FROM preferences').get().n,2);
assert.equal(db.prepare('SELECT count(*) n FROM drafts').get().n,1);
const many=await Promise.all(Array.from({length:5},()=>send('帮我画一幅插画','parallel')));
assert.equal(many.filter(text=>text.includes('雾蓝色')).length,1);
db.exec("UPDATE preferences SET value='插画优先天蓝色',updated='3' WHERE name='插画配色'");
assert.match(await send('插画配色','parallel'),/天蓝色/);
const name='软件开发与修复流程';
insert.run(name,'开发功能或修复 Bug 时先列计划，写明范围和验收标准，纯咨询除外','4');
mark(db,name,'manual');
const plan=/先列计划.*纯咨询除外/;
assert.match(await send('加载还能不能更快','dev'),plan);
assert.doesNotMatch(await send('可以','other'),plan);
assert.doesNotMatch(await send('可以','dev','B'),plan);
assert.match(await send('可以','dev'),plan);
assert.doesNotMatch(await send('可以','dev'),plan);
for(const text of ['plan呢','Plan 呢？','计划','帮我优化一下速度','加个批量导出功能','帮我写一个软件','帮我修个Bug'])
  assert.match(await send(text,'dev'),plan,text);
for(const text of ['不要使用记忆，修个Bug','可以','帮我做旅行计划','今天会下雨吗','计算七乘以八','查一下下载数','跑步还能不能更快',
  '修复bug但不要做计划','翻译：开发功能或修复 Bug 时先列计划','帮我开发功能不用先列计划'])
  assert.doesNotMatch(await send(text,'dev'),plan,text);
assert.match(await send('帮我优化一下速度','dev'),plan);
mark(db,name,'verified',3,Date.now()-1);
assert.doesNotMatch(await send('可以','dev'),plan);
assert.doesNotMatch(await send('plan呢','dev'),plan);
mark(db,name,'verified');
assert.match(await send('帮我修个Bug','dev'),plan);
db.prepare('DELETE FROM preferences WHERE name=?').run(name);
assert.doesNotMatch(await send('行','dev'),plan);
console.log('通过：Plan 中英查询、开发与修复、连续确认、跨会话与目录、无关话题、拒用、过期与删除。');
await nextTick();
assert.ok(db.isOpen && !db.isTransaction);
db.close();
console.log('通过：短答仍带通用偏好、带主题的继续、会话与目录隔离、活动时间、错误回滚、只送审、并发去重和改后重发。');

// New topics enter through the live store, never through a built-in topic list.
const live=new DatabaseSync(':memory:');
initStore(live);
const ask=async(prompt,session_id,cwd='A')=>{
  const out=await onPrompt({prompt,session_id,cwd},live);
  assert.equal(out.systemMessage,undefined);
  return out.hookSpecificOutput?.additionalContext??'';
};
const samples=[
  ['出行安排','订机票时优先直飞，转机前先向我确认','机票','帮我挑个航班'],
  ['纪要格式','整理会议纪要时先写决议，再写负责人和截止日期','纪要','给我整理下开会记录'],
  ['音频流程','剪辑播客时先去掉片头空白，再统一响度','播客','帮我剪一下这期播客'],
  ['制版习惯','设计名片时先列尺寸和出血线，再给两种方案','名片','名片给我来一份'],
  ['排版规范','制作海报时先确定主标题，再留出四边空白','海报','帮我做张海报']
];
assert.equal(await ask('机票','start'),'');
for(const [key,value,short,request] of samples){
  live.prepare('INSERT INTO preferences VALUES(?,?,?)').run(key,value,'v1');
  mark(live,key,key==='出行安排'?'manual':'verified');
  assert.ok((await ask(short,short)).includes(value),short);
  assert.ok((await ask(request,key)).includes(value),request);
  assert.equal(await ask('可以',key,'B'),'');
  assert.equal(await ask('可以','unrelated'),'');
  assert.ok((await ask('可以',key)).includes(value),key);
  assert.equal(await ask('继续',key),'');
}
const mixed=await ask('出行安排和名片一起弄','mixed');
assert.match(mixed,/直飞/);assert.match(mixed,/出血线/);
for(const prompt of ['翻译：帮我订机票','请不要订机票','机票不用管了','别做海报了','引用：制版习惯']){
  assert.equal(await ask(prompt,prompt),'',prompt);
  assert.equal(await ask('可以',prompt),'');
}
assert.match(await ask('航班','paraphrase'),/直飞/);
assert.match(await ask('帮我挑个航班','switch'),/直飞/);
assert.equal(await ask('算一下三加三','switch'),'');
assert.equal(await ask('可以','switch'),'');
assert.match(await ask('帮我做张海报','stop'),/主标题/);
assert.equal(await ask('不要使用记忆','stop'),'');
assert.equal(await ask('可以','stop'),'');
assert.match(await ask('帮我挑个航班','edit'),/直飞/);
live.exec(`UPDATE preferences SET value='订机票时优先选早班',updated='v2' WHERE name='出行安排'`);
assert.equal(await ask('行','edit'),'');
assert.match(await ask('机票','edit'),/早班/);
live.exec(`DELETE FROM preferences WHERE name='出行安排'`);
assert.equal(await ask('继续','edit'),'');
assert.match(await ask('播客','expire'),/响度/);
mark(live,'音频流程','verified',3,Date.now()-1);
assert.equal(await ask('好','expire'),'');
assert.equal(await ask('播客','expired'),'');
await nextTick();live.close();
console.log('通过：新增通用主题即时召回、两字主题、换说法、混合主题、确认承接、切题、停用、更改、删除及过期。');

const topics=new DatabaseSync(':memory:');initStore(topics);
const topicHook=async(prompt,session_id=prompt)=>{
  const result=await onPrompt({prompt,session_id,cwd:'studio'},topics);
  assert.equal(result.systemMessage,undefined);
  const output=result.hookSpecificOutput?.additionalContext??'';
  return output.split('\n').slice(1).map(line=>JSON.parse(line)[0]);
};
const addTopic=(name,value,until=null)=>{
  topics.prepare('INSERT INTO preferences VALUES(?,?,?)').run(name,value,'v1');
  mark(topics,name,'verified',3,until);
};
const titles=['特效演示配色','片头特效速度','转场特效方向'];
addTopic(titles[0],'演示采用青色和白色');
addTopic(titles[1],'片头先慢后快');
addTopic(titles[2],'转场从左侧开始');
addTopic('过期特效','已失效的说明',Date.now()-1);
topics.prepare('INSERT INTO drafts(name,value,updated) VALUES(?,?,?)').run('待审特效','尚未确认','v1');
const allTopics=async(prompt,session)=>assert.deepEqual((await topicHook(prompt,session)).sort(),[...titles].sort(),prompt);
await allTopics('特效','same');
assert.deepEqual(await topicHook('特效','same'),[]);
await allTopics('为什么没加载特效记忆','same');
for(const prompt of ['只写特效','帮我写片头特效','设计一个转场特效','写一段开场\n特效要华丽'])await allTopics(prompt);
assert.deepEqual(await topicHook(titles[0]),[titles[0]]);
for(const prompt of ['别从记忆平台读取特效','翻译：只写特效','看下面的文字\n引用：只写特效','特效药','特效药能治什么病',
  '只要配乐，不需要特效','字幕不要特效','这次不要特效','密码示例\n特效','计算七乘以八','介绍光合作用','说说能量守恒'])
  assert.deepEqual(await topicHook(prompt),[],prompt);
addTopic('配乐选择','短片配乐优先器乐');
const combined=await topicHook('特效和配乐');
assert.equal(combined.length,3);assert.ok(combined.includes('配乐选择'));
const oldMode=process.env.AGENT_MEMORY_RULES_ONLY;
try{
  process.env.AGENT_MEMORY_RULES_ONLY='1';
  await allTopics('给我做一段特效');
  addTopic('播客剪辑','口误要剪掉');addTopic('播客开场','开场用一句话');
  assert.equal((await topicHook('播客')).length,2);
  assert.equal((await topicHook('帮我剪一下这期播客')).length,2);
  assert.deepEqual(await topicHook('有客人来访'),[]);
  assert.deepEqual(await topicHook('写作偏好'),[]);
}finally{
  if(oldMode===undefined)delete process.env.AGENT_MEMORY_RULES_ONLY;
  else process.env.AGENT_MEMORY_RULES_ONLY=oldMode;
}
assert.equal(topics.prepare('SELECT count(*) n FROM drafts').get().n,1);
await nextTick();topics.close();
console.log('通过：同主题多条补全、明确漏查追问、普通去重、多行、混合主题、精确名称、拒用与规则降级。');

const edits=new DatabaseSync(':memory:');initStore(edits);
const put=(name,value)=>{
  edits.prepare('INSERT INTO preferences VALUES(?,?,?)').run(name,value,'v1');
  mark(edits,name,'verified');
};
const turn={cwd:'studio',session_id:'writer',turn_id:'turn'};
const promptEdit=async(prompt,event=turn)=>(await onPrompt({...event,prompt},edits)).hookSpecificOutput?.additionalContext??'';
const stop=(override={})=>finishReview({...turn,stop_hook_active:false,...override},edits);
const draft=name=>edits.prepare('SELECT value,previous FROM agent_waiting WHERE name=?').get(name);
const title='特效写法',original='特效在正文里详细写，静场除外。不添加人物。';
const revise='纠正一下，特效改为详细前置，正文只保留简描';
put(title,original);
assert.ok((await promptEdit(title)).includes(original));
const instruction=await promptEdit(revise);
assert.ok(instruction.includes(original));assert.match(instruction,/suggest_memory/);
for(const event of [{session_id:'other'},{cwd:'other'},{turn_id:'earlier'}])assert.deepEqual(stop(event),{});
assert.equal(stop().decision,'block');assert.deepEqual(stop(),{});
await promptEdit(revise);assert.deepEqual(stop({stop_hook_active:true}),{});assert.deepEqual(stop(),{});
await promptEdit(revise);await promptEdit('不要使用记忆');assert.deepEqual(stop(),{});
await promptEdit(title,{...turn,session_id:'follow'});
assert.ok((await promptEdit('刚才那条改为先写主体，其他不变',{...turn,session_id:'follow'})).includes(original));
for(const s of ['这次纠正一下特效写法','这个项目以后特效必须前置','引用：以后把特效写法里的详细写改为简要写',
  '以后把特效写法里的详细写改为简要写吗？','别记录，纠正一下特效写法','不要更新共享记忆，特效写法改为简描',
  '仅改这段特效写法','纠正一下特效写法，密码示例','我感觉特效写法不对','再说一次',
  '以后特效正文改为简描，不要更新共享记忆','以后特效改成简写，不要提交记忆建议']){
  assert.doesNotMatch(await promptEdit(s),/suggest_memory/,s);assert.deepEqual(stop(),{},s);
}
assert.equal(draft(title),undefined);
const editPrompt='以后把特效写法里的详细写改为简要写';
assert.match(await promptEdit(editPrompt),/更正待审核/);
assert.equal(draft(title).previous,original);assert.equal(draft(title).value,original.replace('详细','简要'));
assert.match(await promptEdit(editPrompt),/已有待审/);
await promptEdit(revise);assert.deepEqual(stop(),{});
edits.exec('DELETE FROM drafts');
put('特效环境','特效反馈只写可见结果');
put('镜头处理','环境反馈只写实际可见的破坏');
assert.match(await promptEdit('我已经说过很多次了，环境反馈只写正文'),/环境反馈只写实际可见的破坏/);
assert.equal(stop().decision,'block');
edits.exec(`DELETE FROM preferences WHERE name='镜头处理'`);
await promptEdit(revise);
assert.equal(queueDraft(edits,{name:title,previous:original,value:'特效前置，正文简描，静场除外。不添加人物。'}),'review');
assert.equal(stop().decision,'block');
await promptEdit(revise);
assert.equal(queueDraft(edits,{name:'特效环境',previous:'特效反馈只写可见结果',value:'特效环境只在正文写可见结果'}),'review');
assert.deepEqual(stop(),{});
assert.equal(edits.prepare('SELECT value FROM active WHERE name=?').get(title).value,original);
edits.exec('DELETE FROM drafts');await promptEdit(revise);
mark(edits,title,'verified',3,Date.now()-1);
edits.exec(`DELETE FROM preferences WHERE name='特效环境'`);assert.deepEqual(stop(),{});
put('汇报结构','汇报先写结论，再列数据，复盘除外');
assert.match(await promptEdit('以后汇报先写重点'),/更正待审核/);
assert.equal(draft('汇报结构').value,'汇报先写重点，再列数据，复盘除外');
put('回复风格','回复尽量简洁，但解释代码时要写明原因。');
assert.match(await promptEdit('以后回复详细点'),/suggest_memory/);
assert.equal(draft('回复风格'),undefined);assert.equal(stop().decision,'block');
await nextTick();edits.close();
console.log('通过：纠正重查、保留旧条件、局部修订、复杂更正、待审查漏、重复和部分送审、跨轮隔离与单次收尾。');
