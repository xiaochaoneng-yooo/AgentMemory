import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {isDevelopmentPlan,skipPlan} from './semantic.mjs';

const session=({session_id,cwd})=>createHash('sha256').update(JSON.stringify([session_id,cwd])).digest('hex');
const text=z.string().trim().min(2).max(200);
export const planInput=z.strictObject({task:z.string().uuid(),scope:text,steps:z.array(text).min(2).max(8),
  acceptance:text,done:z.number().int().min(0).max(8),evidence:text.optional()});
const hint=id=>`先在聊天展示范围、步骤和验收标准，再调用本服务的 task_plan（task=${id}，done=0），逐步更新 done 并向用户报告，完成时给验证证据。`;

// Per-connection, short lived. Never persist prompts, plans, commands or tool results.
export function planGate(db){
  const turns=new Map();
  const live=db.prepare(`SELECT name,value FROM active WHERE name=? AND updated=? AND source IN ('manual','verified')`);
  const current=t=>t && t.expires>Date.now() && t.rule && live.get(t.rule.name,t.rule.updated);
  return {
    start(event){
      const key=session(event),turn={expires:Date.now()+1800000};
      turns.delete(key);
      if(turns.size>=128)turns.delete(turns.keys().next().value);
      turns.set(key,turn);
      return turn;
    },
    require(turn,receipts,prompt){
      if(skipPlan(prompt)||/只(?:问|咨询|解释|分析|讨论)|不(?:要|用|必)动手|先不(?:改|做)|怎么(?:开发|修复)|如何(?:开发|修复)/.test(prompt))return '';
      turn.rule=receipts.find(({name,updated})=>{
        const row=live.get(name,updated);
        return row && isDevelopmentPlan(row) && /先.{0,8}(?:计划|\bplan\b)/i.test(row.value) && !skipPlan(row.value);
      });
      if(!turn.rule)return '';
      turn.id=randomUUID();
      return hint(turn.id);
    },
    check(event){
      const turn=turns.get(session(event));
      if(!current(turn)||turn.done!==undefined)return {};
      if(turn.turnId && turn.turnId!==event.turn_id)return {};
      turn.turnId=event.turn_id;
      return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:hint(turn.id)}};
    },
    submit(input){
      const {task,scope,steps,acceptance,done,evidence}=planInput.parse(input);
      const turn=Array.from(turns.values()).find(t=>t.id===task);
      if(!current(turn))throw Error('计划已失效，请核对当前任务。');
      const key=createHash('sha256').update(JSON.stringify([scope,steps,acceptance])).digest('hex');
      if(new Set(steps).size!==steps.length || done>steps.length || (turn.done===undefined?done!==0:
        key!==turn.key || done<turn.done || done>turn.done+1))throw Error('先提交不同步骤，保持范围和验收不变，done 从 0 开始逐步递增。');
      if(done===steps.length && !evidence)throw Error('完成前须填写实际验证结果。');
      turn.key=key;turn.done=done;
      return `Plan ${done}/${steps.length}：${steps[done]??'已提交验证说明'}。请同步到聊天。`;
    }
  };
}
