import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initStore,mark} from './store.mjs';
import {onPrompt} from './auto.mjs';
import {planGate} from './plan.mjs';
import {setImmediate as tick} from 'node:timers/promises';

const db=new DatabaseSync(':memory:');initStore(db);
const gate=planGate(db);
const event={session_id:'alpha',cwd:'work',turn_id:'one'};
const ask=async prompt=>(await onPrompt({...event,prompt},db,gate)).hookSpecificOutput?.additionalContext??'';
const check=(data=event)=>gate.check(data).hookSpecificOutput?.permissionDecision;
const taskOf=s=>s.match(/task=([a-f0-9-]{36})/)?.[1];
const job='帮我修个Bug';
assert.equal(taskOf(await ask(job)),undefined);
const name='程序开发流程';
db.prepare('INSERT INTO preferences VALUES(?,?,?)').run(name,'开发功能或修复 Bug 时先列计划，写明验收标准，纯咨询除外','1');
mark(db,name,'verified');
const task=taskOf(await ask(job));assert.ok(task);
assert.equal(check(),'deny');assert.equal(check(),'deny');
assert.equal(check({...event,session_id:'beta'}),undefined);
assert.equal(check({...event,cwd:'elsewhere'}),undefined);
const input={task,scope:'修复导出',steps:['复现问题','修复并复测'],acceptance:'测试通过',done:0};
for(const wrong of [{done:1},{steps:['重复','重复']},{acceptance:''},{task:'bad'}])assert.throws(()=>gate.submit({...input,...wrong}));
assert.equal(check(),'deny');assert.match(gate.submit(input),/0\/2/);assert.equal(check(),undefined);
assert.throws(()=>gate.submit({...input,done:2,evidence:'测试通过'}));
assert.match(gate.submit({...input,done:1}),/1\/2/);
assert.throws(()=>gate.submit({...input,done:2}));
assert.match(gate.submit({...input,done:2,evidence:'导出用例已通过'}),/2\/2/);
assert.ok(taskOf(await ask('可以')));assert.throws(()=>gate.submit(input));assert.equal(check(),'deny');
for(const text of ['可以','不要使用记忆，帮我修个Bug','帮我修个Bug但不用计划','只讨论怎么修复Bug','翻译：帮我修个Bug','计划呢','帮我做旅行计划','计算七乘以八']){
  assert.equal(taskOf(await ask(text)),undefined,text);assert.equal(check(),undefined,text);
}
assert.ok(taskOf(await ask(job)));mark(db,name,'verified',3,Date.now()-1);assert.equal(check(),undefined);
mark(db,name,'manual');assert.ok(taskOf(await ask(job)));
db.exec(`UPDATE preferences SET updated='2',value='开发功能不用先列计划，验收标准不变'`);
assert.equal(check(),undefined);assert.equal(taskOf(await ask(job)),undefined);
await tick();db.close();console.log('通过：先计划后操作、错误清单、进度验证、跨会话与目录隔离、承接、跳过、过期与改动。');
