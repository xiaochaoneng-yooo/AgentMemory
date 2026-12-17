import {onPrompt} from '../auto.mjs';

// Optional review-mode hook, never installed by link.mjs.
export async function adapt({hook_event_name:event,session_id,cwd,prompt}){
  if(!['BeforeAgent','UserPromptSubmit'].includes(event) || typeof prompt!=='string' || !prompt.trim()
    || prompt.length>1048576 || typeof session_id!=='string' || !session_id || typeof cwd!=='string')return {};
  const result=await onPrompt({session_id:event+':'+session_id,cwd,prompt});
  const additionalContext=result.hookSpecificOutput?.additionalContext;
  if(!additionalContext)return {};
  return event==='BeforeAgent'?{hookSpecificOutput:{additionalContext}}:result;
}
if(import.meta.main)try{
  let raw='';process.stdin.setEncoding('utf8');
  for await(const chunk of process.stdin){raw+=chunk;if(raw.length>1048576)throw Error('size');}
  console.log(JSON.stringify(await adapt(JSON.parse(raw))));
}catch{console.log('{}');}
