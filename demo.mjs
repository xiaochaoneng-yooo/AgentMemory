import assert from 'node:assert/strict';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = import.meta.dirname;
const clients = new Set();
async function connect(id, project) {
  const client = new Client({name:id,version:'1.0.0'});
  clients.add(client);
  const args = [join(root,'server.mjs')];
  if (project) args.push(join(root,'fixtures',project));
  await client.connect(new StdioClientTransport({command:process.execPath, args, env:{AGENT_MEMORY_DEMO:'1'}}));
  return client;
}
async function run(client, name, args={}, rejected=false) {
  const r = await client.callTool({name,arguments:args});
  assert.equal(!!r.isError, rejected, name);
  return rejected ? null : JSON.parse(r.content[0].text);
}
const name = '演示排版'+randomUUID().slice(0,8);
const value = '小标题用靛蓝色';
const revised = '小标题用深绿色';
const read = async client => (await run(client,'recall',{query:'排版'})).preferences.find(row=>row.name===name)?.value;
try {
  const a = await connect('demo-a','a');
  await run(a,'remember',{name,value});
  const first = (await run(a,'project_memory')).projectNotes;
  await a.close();
  clients.delete(a);
  const b = await connect('demo-b','b');
  assert.equal(await read(b),value);
  console.log('通过：甲写入并退出，乙启动后查到“'+value+'”。');
  const second = (await run(b,'project_memory')).projectNotes;
  assert.ok(first.includes('松石绿') && !first.includes('宋体'));
  assert.ok(second.includes('宋体') && !second.includes('松石绿'));
  assert.equal((await run(b,'recall',{query:'松石绿 宋体'})).preferences.length,0);
  const c = await connect('demo-unbound');
  assert.ok(!(await c.listTools()).tools.some(t=>t.name==='project_memory'));
  console.log('通过：甲乙分别只读取自己的项目笔记，未绑定项目时不提供项目工具。');
  await run(b,'remember',{name,value:revised,previous:value});
  assert.equal(await read(c),revised);
  await run(c,'remember',{name,value},true);
  await run(c,'remember',{name,value,previous:value},true);
  await run(c,'forget',{name,previous:value},true);
  assert.equal(await read(b),revised);
  console.log('通过：更正为“'+revised+'”，并拒绝重复写入、旧值覆盖和旧值删除。');
  await run(b,'remember',{name:name+'测试',value:'密码字段（虚构测试）'},true);
  await run(c,'forget',{name,previous:revised});
  assert.equal(await read(b),undefined);
  console.log('通过：敏感关键词样例被拒绝，删除后另一客户端查不到演示偏好。');
} finally {
  for (const client of clients) await client.close();
}
