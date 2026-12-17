import {lstatSync,readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname,join,resolve,extname} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parse as toml,stringify} from 'smol-toml';
import jsonc from 'jsonc-parser';
import {key} from './profiles.mjs';

export function render(p){
  if(p.kind==='toml')return stringify(p.block).trimEnd();
  if(p.kind==='yaml')return `mcp_servers:\n  ${key}: ${JSON.stringify(p.entry)}`;
  return JSON.stringify(p.block,null,2);
}
export class Stop extends Error {}
const equal=(a,b)=>isDeepStrictEqual(structuredClone(a),structuredClone(b));
function requireOk(test,msg){if(!test)throw new Stop(msg);}
function object(o){return o!==null && typeof o==='object' && !Array.isArray(o);}
function decode(text,t){
  if(t)return toml(text);
  const errors=[],tree=jsonc.parseTree(text,errors,{allowTrailingComma:true});
  requireOk(!errors.length && tree?.type==='object','配置不是有效的 JSON/JSONC 对象，已停止。');
  function check(node){
    if(node.type==='object'){
      const keys=node.children.map(prop=>prop.children[0].value);
      requireOk(!keys.includes('__proto__') && keys.length===new Set(keys).size,'配置有重复键或危险键，已停止。');
    }
    node.children?.forEach(check);
  }
  check(tree);
  return jsonc.getNodeValue(tree);
}

export function merge(p,original){
  const t=p.kind==='toml',bom=original.startsWith('\uFEFF')?'\uFEFF':'';
  const text=original.slice(bom.length)||(t?'':'{}');
  const obj=decode(text,t);
  let parent=obj;
  for(const k of p.path.slice(0,-1)){
    if(!Object.hasOwn(parent,k))parent[k]={};
    parent=parent[k];requireOk(object(parent),'配置结构冲突，未覆盖。');
  }
  requireOk(!Object.hasOwn(parent,'agent-memory'),'发现旧版 agent-memory，请先核对服务和权限，不重复安装。');
  if(Object.hasOwn(parent,key)){
    requireOk(equal(parent[key],p.entry),'同名服务已有不同配置。保留原样，核对权限、钩子及库路径，不重复添加。');
    return original;
  }
  if(p.kind==='v1')requireOk(!Object.hasOwn(parent,'servers'),'疑似 v2，请核对版本。');
  if(p.kind==='v2')requireOk(!Object.hasOwn(obj.mcp,key) && !Object.hasOwn(obj.mcp,'agent-memory'),'发现 v1 同名项，请核对版本。');
  const eol=text.includes('\r\n')?'\r\n':'\n';
  const updated=t?text+(text?eol+eol:'')+render(p).replaceAll('\n',eol)+eol:
    jsonc.applyEdits(text,jsonc.modify(text,p.path,p.entry,{formattingOptions:{insertSpaces:true,tabSize:2,eol}}));
  parent[key]=p.entry;
  requireOk(equal(decode(updated,t),obj),'合并后原配置发生变化，已停止。');
  return bom+updated;
}

function inspect(path,folder=false){
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if(stat)requireOk(folder?stat.isDirectory():stat.isFile() && stat.nlink===1 && stat.size<8*1024*1024,'拒绝链接、非普通文件或超大配置。');
  return stat;
}
function checkFolders(dir){
  for(let d=dir;d!==dirname(d);d=dirname(d))inspect(d,true);
}
function backup(file,bytes){
  const windows=process.platform==='win32';
  const dir=join(import.meta.dirname,'..','上一版','客户端接入');
  checkFolders(dir);
  mkdirSync(dir,{recursive:true,mode:0o700});
  const hash=x=>createHash('sha256').update(x).digest('hex');
  const path=join(dir,hash(file).slice(0,24)+(windows?'.dpapi':'.bak'));
  // Never copy client credentials into the workspace being configured or the command line.
  const protect=(action,data)=>execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$buf=[Convert]::FromBase64String([Console]::In.ReadToEnd());[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($buf,$null,'CurrentUser')))`],
    {input:data.toString('base64'),windowsHide:true,timeout:15000,stdio:['pipe','pipe','pipe'],maxBuffer:16*1024*1024});
  if(inspect(path)){
    const old=readFileSync(path);
    const raw=windows?Buffer.from(protect('Unprotect',Buffer.from(old.toString(),'base64')).toString(),'base64'):old;
    requireOk(raw.equals(bytes),'存在另一份备份，先核对再操作。');
  }else writeFileSync(path,windows?protect('Protect',bytes):bytes,{flag:'wx',mode:0o600});
  return path;
}
export function configure(p,target,apply){
  requireOk(!['fields','yaml'].includes(p.kind),'此平台请用 show 按字段接入，禁止整份覆盖。');
  requireOk(target,'请用 --file 明确配置文件。');
  const file=resolve(target),dir=dirname(file);
  requireOk((p.kind==='toml'?['.toml']:['.json','.jsonc']).includes(extname(file).toLowerCase()),'配置扩展名不符。');
  checkFolders(dir);
  const exists=inspect(file),bytes=exists?readFileSync(file):Buffer.alloc(0);
  const before=bytes.toString('utf8');
  requireOk(!exists || before.trim().length>0,'原配置为空，请先确认它不是正在保存的配置。');
  requireOk(Buffer.from(before).equals(bytes),'仅支持 UTF-8。');
  const after=merge(p,before);
  if(before===after)return {file,status:'unchanged'};
  if(!apply)return {file,status:exists?'would-merge':'would-create'};
  const saved=exists?backup(file,bytes):null;
  mkdirSync(dir,{recursive:true,mode:0o700});
  const temp=join(dir,'.agent-memory-'+randomUUID()+'.tmp');
  writeFileSync(temp,after,{flag:'wx',mode:0o600,flush:true});
  requireOk(exists?inspect(file) && readFileSync(file).equals(bytes):!inspect(file),'配置已被改动，停止替换，请核对临时文件。');
  renameSync(temp,file);
  requireOk(readFileSync(file,'utf8')===after,'落盘复核失败，请检查备份。');
  return {file,status:exists?'merged':'created',backup:saved};
}
