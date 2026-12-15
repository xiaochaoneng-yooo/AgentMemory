import {mkdir,rename,stat} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {createRequire} from 'node:module';

const mode=process.argv[2];
if(!['bge','full'].includes(mode))throw Error('Choose bge or full');
if(mode==='full'){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('Full mode requires Windows x64');
  const engine=createRequire(new URL('../engine/package.json',import.meta.url));
  await import('../engine/check-local.mjs');
  engine.resolve('@node-llama-cpp/win-x64-vulkan');
}
const dir=resolve(import.meta.dirname,'../models');
await mkdir(dir,{recursive:true});
const bge='Xenova/bge-small-zh-v1.5/resolve/08d7186b7de51be7c12444137221ad96825593d6/';
const files=[
  ['tokenizer_config.json',bge+'tokenizer_config.json',367,'e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a'],
  ['tokenizer.json',bge+'tokenizer.json',439125,'48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26'],
  ['model.onnx',bge+'onnx/model.onnx',94851877,'69a0b846f4f116b5e6aabf9546ea6754d02264f3211a13a1bd69b31b8040749a']
];
if(mode==='full')files.push(['qwen.gguf','unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/0b0406b39725d752255ffeb48f102c66f98e14aa/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',2497281120,'3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597']);
async function verify(path,size,digest){
  if((await stat(path)).size!==size)throw Error('Size mismatch');
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  if(hash.digest('hex')!==digest)throw Error('SHA-256 mismatch');
}
for(const [name,source,size,digest] of files){
  const target=join(dir,name);
  try{await verify(target,size,digest);console.log(`Verified ${name}`);continue}
  catch(e){if(e.code!=='ENOENT')throw Error(`Existing ${name} failed verification; move it aside before retrying`)}
  const partial=target+'.'+randomUUID()+'.partial';
  console.log(`Downloading ${name} (${size} bytes)`);
  try{
    const response=await fetch('https://modelscope.cn/models/'+source,{signal:AbortSignal.timeout(3600000)});
    if(!response.ok)throw Error('HTTP '+response.status);
    await pipeline(response.body,createWriteStream(partial,{flags:'wx'}));
    await verify(partial,size,digest);
    await rename(partial,target);
    console.log(`Verified ${name}`);
  }catch(e){throw Error(`${name} was not installed (${e.cause?.code||e.message}). Retry or place the matching file under models/.`)}
}
