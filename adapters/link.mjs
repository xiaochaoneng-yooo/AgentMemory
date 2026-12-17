import {parseArgs} from 'node:util';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {profiles,profile,launch} from './profiles.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

export async function connect(mode='review'){
  const client=new Client({name:'agent-memory-link',version:'1.0.0'});
  try{
    await client.connect(new StdioClientTransport({...launch(mode),stderr:'ignore'}),{timeout:12000});
    return client;
  }catch(err){await client.close();throw err;}
}

export async function probe(mode='review'){
  const client=await connect(mode);
  try{
    const names=(await client.listTools()).tools.map(x=>x.name).sort();
    const expected=mode==='full'?['memory']:mode==='review'?['memory_status','recall','suggest_memory']:['memory_status','recall'];
    if(names.join()!==expected.join())throw Error('tools');
    const call=mode==='full'?{name:'memory',arguments:{action:'memory_status'}}:{name:'memory_status',arguments:{}};
    const status=await client.callTool(call);
    if(status.isError || !Array.isArray(JSON.parse(status.content[0].text).jobs))throw Error('status');
    return {probe:'local-stdio-ok',tools:names};
  }finally{await client.close();}
}

const usage=`node adapters/link.mjs list | doctor | show ID | plan ID | install ID --apply | call
  --mode read|review|full  默认 review，full 才可直接改删；--file 指定目标配置文件
  call 从标准输入读一份 JSON：{"action":"recall","query":"排版"}，详见 AI接入.md`;

async function run(){
  const {positionals:[op='list',id,...rest],values:{mode,file,apply}}=parseArgs({allowPositionals:true,
    options:{mode:{type:'string',default:'review'},file:{type:'string'},apply:{type:'boolean'}}});
  const configOp=['plan','install'].includes(op);
  if(rest.length || (id!==undefined)!==(configOp || op==='show') || (id && !Object.hasOwn(profiles,id)) ||
    !['read','review','full'].includes(mode) || !!apply!==(op==='install') || (file!==undefined && (!configOp || !file.trim())))throw Error('usage');
  const print=x=>console.log(JSON.stringify(x,null,2));
  if(op==='list'){
    console.log(usage);
    for(const [name,[label,,target,hint]] of Object.entries(profiles))console.log([name,label,target&&`${existsSync(target)?'文件存在':'未见默认文件'} ${target}`,hint].filter(Boolean).join(' | '));
    return;
  }
  if(op==='doctor')return print(await probe(mode));
  if(op==='call'){
    let raw='';process.stdin.setEncoding('utf8');
    for await(const part of process.stdin){raw+=part;if(raw.length>65536)throw Error('input');}
    const {action,...args}=JSON.parse(raw.replace(/^\uFEFF/,''));
    if(!['recall','memory_status','suggest_memory','remember','forget'].includes(action) || (action==='recall' && !args.query?.trim()))throw Error('action');
    const client=await connect(mode);
    try{
      const response=await client.callTool(mode==='full'?{name:'memory',arguments:{action,...args}}:{name:action,arguments:args});
      if(response.isError)throw Error('rejected');
      return print(JSON.parse(response.content[0].text));
    }finally{await client.close();}
  }
  if(!configOp && op!=='show')throw Error('usage');
  const p=profile(id,mode);
  const {configure,render,Stop}=await import('./config.mjs');
  if(op==='show')return console.log(render(p));
  const target=file?resolve(file):p.file;
  try{
    const preview=configure(p,target,false);
    if(!apply)return print({...preview,mode,profile:id});
    if(id==='workbuddy' && !file && !existsSync(target))throw new Stop('WorkBuddy 默认文件不存在，请从连接器确认位置或使用 show。');
    const health=await probe(mode);
    print({...configure(p,target,true),...health,client:'待在目标客户端内复核'});
  }catch(error){
    if(!(error instanceof Stop))throw error;
    console.error(error.message);process.exitCode=1;
  }
}

if(import.meta.main)run().catch(error=>{
  console.error(error.message==='usage'?usage:error.code==='ERR_MODULE_NOT_FOUND'?'缺少解析依赖，请在安装根目录运行 npm ci --ignore-scripts。':
    '接入未完成：请检查参数、UTF-8 配置、权限及服务健康状态。为保护隐私不输出原始数据。');
  process.exitCode=1;
});
