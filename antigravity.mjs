import { onPrompt } from './auto.mjs';

// Antigravity invokes this command again after tool calls. Only handle a new user turn.
export async function preInvocation(event,db){
  const {hookEventName,invocationNum,conversationId,rootConversationId,cwd,lastUserInput}=event;
  if(hookEventName!=='PreInvocation' || invocationNum!==0 ||
    typeof conversationId!=='string' || !conversationId.trim() ||
    (rootConversationId && rootConversationId!==conversationId) ||
    typeof lastUserInput!=='string' || !lastUserInput.trim())return {};
  const result=await onPrompt({prompt:lastUserInput,session_id:'antigravity:'+conversationId,cwd},db);
  const message=result.hookSpecificOutput?.additionalContext;
  return message?{injectSteps:[{systemMessage:{systemMessage:message}}]}:{};
}

if(import.meta.main){
  try {
    process.stdin.setEncoding('utf8');
    let raw='';
    for await(const chunk of process.stdin){
      raw+=chunk;
      if(raw.length>1048576)throw Error('oversize');
    }
    console.log(JSON.stringify(await preInvocation(JSON.parse(raw))));
  } catch {
    // A memory outage must not block work or expose the prompt in logs.
    console.log('{}');
    console.error('AgentMemory: Antigravity recall skipped.');
  }
}
