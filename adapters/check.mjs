import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';
import {parse} from 'smol-toml';

const root=resolve(import.meta.dirname,'..');
mkdirSync(join(root,'audit-run'),{recursive:true});
const dir=mkdtempSync(join(root,'audit-run','agent-link-test-'));
console.log('隔离目录',dir);
mkdirSync(join(dir,'adapters'));
for(const name of ['server','store','semantic','organize','auto','adapters/link','adapters/config','adapters/http','adapters/profiles','adapters/prompt']){
  copyFileSync(join(root,name+'.mjs'),join(dir,name+'.mjs'));
}
// Only the isolated copy opens a database. All dependencies resolve from the installation root.
const entry=name=>pathToFileURL(join(dir,'adapters',name+'.mjs')).href;
const {profiles,profile,launch}=await import(entry('profiles'));
const {configure,merge,render}=await import(entry('config'));
const {probe}=await import(entry('link'));
const {start}=await import(entry('http'));
const {adapt}=await import(entry('prompt'));
assert.equal(launch().args[0],join(dir,'server.mjs'));
const cli=(args,input)=>spawnSync(process.execPath,[join(dir,'adapters/link.mjs'),...args],{encoding:'utf8',input:JSON.stringify(input),timeout:15000});
const json=(args,input)=>{const r=cli(args,input);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
const name='联测排版',value='章节标题选靛青色';
const full=['call','--mode','full'];
const call=(c,tool,args={})=>c.callTool({name:tool,arguments:args});
const recall=async c=>JSON.parse((await call(c,'recall',{query:name})).content[0].text).preferences[0]?.value;
const read=['memory_status','recall'],review=[...read,'suggest_memory'];
for(const [mode,tools] of [['read',read],['review',review],['full',['memory']]])assert.deepEqual((await probe(mode)).tools,tools);
json(full,{action:'remember',name,value});
assert.equal(json(['call'],{action:'recall',query:name}).preferences[0].value,value);
assert.equal(cli(['call'],{action:'forget',name,previous:value}).status,1);
assert.equal(cli(['call'],{action:'recall',query:' '}).status,1);
assert.equal(cli(['install','cursor','--file',join(dir,'never.json')]).status,1);
assert.ok(!existsSync(join(dir,'never.json')));
for(const event of ['UserPromptSubmit','BeforeAgent']){
  const context=await adapt({hook_event_name:event,session_id:'fixture',cwd:dir,prompt:name});
  assert.ok(context.hookSpecificOutput.additionalContext.includes(value));
}
assert.deepEqual(await adapt({hook_event_name:'AfterAgent',prompt:name}),{});
console.log('CLI 写入/查询、权限分离、Claude 与 Gemini 事件通过');
for(const id of Object.keys(profiles)){
  const p=profile(id),txt=render(p);
  const block=p.kind==='toml'?parse(txt):p.kind==='yaml'?{mcp_servers:{'shared-memory':JSON.parse(txt.split('shared-memory: ')[1])}}:JSON.parse(txt);
  const spec=p.path.reduce((o,k)=>o[k],block);
  const params=Array.isArray(spec.command)?{command:spec.command[0],args:spec.command.slice(1),env:spec.environment}:
    {command:spec.command,args:spec.args,env:spec.env};
  assert.deepEqual(structuredClone(params),launch());
  if(!['fields','yaml'].includes(p.kind)){
    const sample=p.kind==='toml'?'# preserve\r\n[other]\r\nflag=true\r\n':'\uFEFF{\r\n// preserve\r\n"other":{"flag":true},\r\n}';
    const merged=merge(p,sample);assert.ok(merged.includes('preserve'));assert.equal(merge(p,merged),merged);
    assert.throws(()=>merge(profile(id,'full'),merged));
    const file=join(dir,id+(p.kind==='toml'?'.toml':'.json'));
    assert.equal(configure(p,file,false).status,'would-create');assert.ok(!existsSync(file));
    assert.equal(configure(p,file,true).status,'created');assert.equal(configure(p,file,true).status,'unchanged');
  }
  const client=new Client({name:'agent-memory-test',version:'1'});
  try{
    await client.connect(new StdioClientTransport({...params,stderr:'ignore'}));
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),review);
    assert.equal(await recall(client),value,id);
  }finally{await client.close();}
}
const p=profile('cursor');
const sample=join(dir,'有 空格.json');
const original='{\n// keep\n"mcpServers":{"other":{"command":"other"}},"unrelated":true}';
writeFileSync(sample,original);
const install=['install','cursor','--file',sample,'--apply'];
const receipt=json(install);
assert.equal(receipt.status,'merged');assert.ok(existsSync(receipt.backup));
assert.ok(readFileSync(sample,'utf8').includes('// keep'));
assert.equal(json(install).status,'unchanged');
assert.equal(cli([...install,'--mode','full']).status,1);
assert.equal(readFileSync(sample,'utf8'),merge(p,original));
writeFileSync(sample,original);assert.equal(json(install).status,'merged');
for(const text of ['[]','{"mcpServers":false}','{"x":1,"x":2}','{"mcpServers":','{"__proto__":{}}'])assert.throws(()=>merge(p,text));
assert.throws(()=>merge(profile('codex'),'[invalid'));
assert.throws(()=>merge(profile('codex'),'[mcp_servers.agent-memory]\ncommand="node"'),/旧版/);
assert.throws(()=>merge(p,'{"mcpServers":{"agent-memory":{"command":"node"}}}'),/旧版/);
assert.throws(()=>merge(profile('opencode'),'{"mcp":{"agent-memory":{}}}'),/v1/);
console.log(`${Object.keys(profiles).length} 份配置的实际启动参数、跨进程读取、配置合并和冲突检测通过`);
const token=randomBytes(32).toString('hex');
const api=JSON.parse(readFileSync(join(import.meta.dirname,'openapi.json'),'utf8'));
assert.equal(api.servers[0].url,'http://127.0.0.1:17866');
assert.deepEqual(api.security,[{localBearer:[]}]);
assert.deepEqual(Object.keys(api.paths).sort(),['/v1/memory_status','/v1/recall']);
await assert.rejects(start({port:0,token:'weak'}));await assert.rejects(start({port:0,token,mode:'full'}));
for(const mode of ['read','review']){
  const {url,close}=await start({port:0,token,mode});
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  const post=(path,body={},h=headers)=>fetch(url+path,{method:'POST',headers:h,body:JSON.stringify(body)});
  const clients=[];
  try{
    for(const path of ['/mcp','/sse','/messages','/v1/recall'])assert.equal((await post(path,{},{})).status,401);
    assert.equal((await post('/v1/recall',{}, {...headers,origin:'https://invalid.example'})).status,403);
    assert.equal((await post('/v1/recall',{query:' '})).status,400);
    assert.equal((await post('/v1/recall',{query:name,detail:true})).status,400);
    assert.equal((await post('/v1/forget',{name,previous:value})).status,404);
    assert.ok(Array.isArray((await (await post('/v1/memory_status')).json()).jobs));
    assert.equal((await (await post('/v1/recall',{query:name})).json()).preferences[0].value,value);
    for(const [path,Transport] of [['/mcp',StreamableHTTPClientTransport],['/sse',SSEClientTransport]]){
      const c=new Client({name:'memory-test',version:'1'});clients.push(c);
      await c.connect(new Transport(new URL(url+path),{requestInit:{headers:{authorization:headers.authorization}}}),{timeout:6000});
      assert.deepEqual((await c.listTools()).tools.map(t=>t.name).sort(),mode==='read'?read:review);
      assert.equal(await recall(c),value);assert.ok((await call(c,'forget',{name,previous:value})).isError);
      assert.ok((await call(c,'recall',{query:''})).isError);
    }
    const draft={name:'联测配色',value:'插画倾向浅蓝色'};
    assert.equal((await post('/v1/suggest_memory',draft)).status,mode==='review'?200:404);
    assert.equal((await (await post('/v1/recall',{query:draft.name})).json()).preferences.length,0);
  }finally{for(const c of clients)await c.close();await close();}
  await assert.rejects(post('/v1/memory_status'));
}
json(full,{action:'forget',name,previous:value});
assert.equal(json(['call'],{action:'recall',query:name}).preferences.length,0);
console.log('Streamable HTTP、SSE、REST、鉴权、越权拒绝、待审隔离、关闭和删除复查通过');
