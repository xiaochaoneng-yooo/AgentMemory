import { openStore, sensitive, recordHits, write, touch, memoryParts } from './store.mjs';
import { createHash } from 'node:crypto';
import { defaultLimit, queueDraft, blocked, enrich, completeTopics, reviewHint, correctionHint, planIntent, developmentPlans, skipPlan, isDevelopmentPlan } from './semantic.mjs';

// Keep the original deterministic shortcuts for common preferences.
const person = /人物|角色|定妆|设定图|人设图|三视图|资产图|身高尺|身高标尺/;
const files = /文件|保存|存放|下载|存储|磁盘|目录|盘符|素材|输出路径|导出|放在哪/;
const rules = [
  ['回复语言', /(?:用|使用|以)?(简体中文|繁体中文|中文|英文|英语|汉语)(?:来)?(?:回复|回答|交流|沟通|答复)|(?:回复|回答|交流|沟通|答复)(?:都)?(?:改用|使用|用|改成)(简体中文|繁体中文|中文|英文|英语|汉语)/, m=>`用${m[1]||m[2]}回复`],
  ['回复风格', /(?:回复|回答|说话|答复|表达)(?:都|要|尽量|请|保持|改为|更)*(简短|简洁|精简|精炼|简明|详细|详尽|具体)(?:一点|一些|点|些)?/, m=>`回复尽量${m[1]}`],
  ['人物身高标尺', /(?:制作|生成|做|画)?(?:人物|角色)?(?:资产图|定妆图|设定图|人设图|三视图)(?:时|都|上|里|要|需要|得|必须|记得|固定|一定|请)*(不要|不再|不用|无需)?(?:加上|放上|加|带上|带|附上|标注|有)(?:人物)?身高(?:标尺|尺|刻度尺)/, m=>`人物资产图${m[1]?'不加':'需要'}身高标尺`,person],
  ['人物视角', /(?:人物|角色)(?:资产图|定妆图|设定图|人设图)(?:都|要|需要|必须|用|做成|展示)*(多角度|三视图|多视角)(?:展示)?/,m=>`人物资产图采用${m[1]}`,person],
  ['文件存放', /(?:所有|生成的|下载的)?(?:文件|素材|成果|下载文件|输出文件)(?:都|优先|尽量|默认|请|要|存放在|放在|存到|存放到|放到|保存到|保存在|放|存|用)+(非[Cc]|[D-Zd-z])盘/,m=>`文件优先存放在${m[1].toUpperCase()}盘`,files],
  ['字幕导出', /字幕(?:都|要|请|给我)*(直接|单独|单独直接)导出/,m=>`字幕${m[1]}导出`,/字幕|剪映|成片|视频导出/],
  ['视频后期', /(?:生成视频|视频生成|视频)(?:都|要|默认|时)*(不使用|不用|不要做|不要|不做|无需|使用|需要)后期(?:制作|处理)?/,m=>`视频生成默认${/^(不|无)/.test(m[1])?'不使用':'使用'}后期制作`,/视频|后期|成片/],
  ['细节保留', /(?:不要|别|不允许|禁止)(?:再)?(?:擅自|随便)?(?:删减|删除|省略)(?:剧情|原文|任何)?细节/,()=> '保留原有细节，不擅自删减',/改稿|改写|创作|剧本|小说|分镜|提示词|视频|细节/]
].map(([name,pattern,render,topic]) => ({name,match:new RegExp(`^${prefix()}(?:${pattern.source})(?:吧|哈|哦)?$`),render,topic}));

// Closed slots only: never persist arbitrary prompt fragments as a fallback summary.
const formats=[
  [/^(?:写|做|出)?(汇报|工作汇报|周报|月报|日报|报告|总结|工作总结|会议纪要|回复|回答|答复)(?:的?时候|时)?(?:我)?(?:都|要|请|喜欢|习惯|默认|一般会|都要|必须)?(?:先写|先列出|先列|先给出|先给|先说|先讲|先放)(结论|结果|重点|摘要)(?:，?再(?:写|列出|列|给出|给|说|讲|放|补充|展开)(关键数据|具体数据|数据|理由|细节|分析|过程|原因|依据|建议))?$/,
    ([,scope,first,next])=>[scope+'结构',`${scope}先写${first}${next?'，再列'+next:''}`]],
  [/^(?:订|买|选|预订)(机票|航班)(?:的?时候|时)?(?:我)?(?:都|要|请|都要)?(?:优先考虑|优先选择|优先选|优先|首选|偏爱|喜欢)(直飞|早班|晚班|靠窗|靠过道)(?:航班|座位)?$/,
    ([,,choice])=>['航班选择',`订机票时优先选${choice}`]],
  [/^(?:修复|修|处理|排查)(?:一个)?(?:bug|缺陷|故障)(?:的?时候|时)?(?:都要|都|要|请|必须)?先复现(?:问题)?，?再(?:做|跑|进行)?(回归测试|回归验证|修复|定位原因|排查原因)$/i,
    ([,next])=>['故障处理顺序',`修复缺陷时先复现问题，再${next.startsWith('回归')?'做':''}${next}`]],
  [/^(?:做|写|生成|制作)?(视频|短片|分镜|文案|脚本|回复|回答|报告|周报|字幕|海报|插画)(?:的?时候|时)?(?:都|请|默认)?(不要再|不要|不加|不使用|不用|不做|禁止|必须|要|需要|优先)(?:添加|使用|加|带|用)?(背景音乐|配乐|字幕|水印|旁白|特效|人声|表情符号|表格|小标题|序号|编号|英文|中文)$/,
    ([,scope,mode,item])=>[scope+item,`${scope}${mode.startsWith('不')?'不使用':mode+'使用'}${item}`]]
];
const recurring=/^(?:我(?:已经|都)?(?:说|提醒|强调)(?:过|了)?(?:很多|好几|多|几)次(?:了)?|再强调一遍|再说一次)[，,:：。！!]+/;
function structuredPreference(text){
  if(text.length>160 || process.env.AGENT_MEMORY_EXTRACTOR==='local')return;
  const compact=text.replace(/\s+/g,'').replace(/[。！!]+$/,'').replace(/,/g,'，');
  const body=compact.replace(recurring,'以后').replace(/^(?:请|麻烦你)?(?:我(?:平时|习惯|通常|一般|喜欢|更喜欢|希望以后|希望今后|以后|今后|一直|偏好)|每次|每回|今后|以后|从今以后|往后|平时|默认|一律)(?:都|请|你|给我|，)*/,'');
  if(body===compact)return;
  const [,main,exception]=body.match(/^(.+?)(?:[，。；](复盘|复盘报告|紧急情况|特殊情况|技术报告|技术文档|正式报告|英文回复|用户明确要求时|我明确要求时|我另有要求时)除外)?$/)??[];
  if(!main)return;
  if(exception){
    const rule=rules.find(r=>r.match.test('以后'+main));
    if(rule)return [rule.name,rule.render(rule.match.exec('以后'+main))+'，'+exception+'除外'];
  }
  for(const [pattern,render] of formats){
    const match=main.match(pattern);
    if(!match)continue;
    const [name,value]=render(match);
    return [name,value+(exception?`，${exception}除外`:'')];
  }
}

function prefix() {
  return '(?:请|麻烦你|我希望你)?(?:从现在起|从今以后|以后|今后|往后|将来|平时|默认|我平时|我一直|我习惯|我更喜欢|我喜欢|我偏好|我通常|我希望以后|请记住|记住)(?:你|请|都|给我|帮我|统一|默认|优先|尽量|还是|改成|改为|，|,|：|:)*';
}

function extract(text) {
  const found = new Map();
  const pair=structuredPreference(text);
  if(pair)return new Map([pair]);
  if (text.length>220 || sensitive.test(text) || /[\r\n?？“”「」《》<>`'"@]|项目|本次|这次|这回|这个|这部|当前|今天|暂时|临时|仅限|只限|举例|比如|例如|假如|假设|如果|示例|原文如下|不要记|别记|不保存|不要保存|不要存|别存|不用记|不记录|不共享|不分享|不要共享|仅在|仅此|测试|翻译|转述|引用|台词|剧中|但是|除非|不过|仅供/.test(text)) return found;
  const parts = text.replace(/\s/g,'').replace(recurring,'以后').replace(/^(?:每次|每回|我一般|我通常都)/,'以后').split(/[。！!；;]/).filter(Boolean);
  for (const part of parts) {
    const rule=rules.find(r=>r.match.test(part));
    if (!rule || found.has(rule.name)) return new Map();
    found.set(rule.name,rule.render(rule.match.exec(part)));
  }
  return found;
}

// Rebuild only a known slot. Free-form rules and ambiguous changes need an agent comparison.
function reviseSlot(name,old,next){
  const [,main,tail='',exception='']=old.match(/^([^，。；]+)(，再列[^，。；]+)?(，[^，。；]+除外)?[。]?$/)??[];
  if(!main || extract('以后'+main).get(name)!==main)return;
  const parts=next.split(/(?=，[^，]+除外$)/);
  if(exception && parts[1] && exception!==parts[1])return;
  return parts[0]+(parts[0].includes('，再列')?'':tail)+(parts[1]||exception);
}
// A bounded, explicit old -> new edit; no arbitrary prompt or whole message is saved.
function replacement(text){
  return text.trim().match(/^(?:以后|今后|往后)把([^，。；、]{2,40}?)(?:里的|中的)([\p{L}\p{N} ]{2,32})(?:改为|改成)([\p{L}\p{N} ]{2,32})[。！!]?$/u);
}

// Cache only delivery receipts. An edit or deletion invalidates all affected sessions.
function deliver(db,notes,session,force,receipts,review){
  if(!notes.some(n=>typeof n==='object'))return notes;
  return write(db,()=>{
    const now=Date.now();
    db.prepare('DELETE FROM delivered WHERE sent<=?').run(now-1800000);
    const seen=db.prepare('SELECT 1 FROM delivered WHERE session=? AND name=?');
    const live=db.prepare('SELECT updated,source FROM active WHERE name=? AND value=?');
    const save=db.prepare('INSERT OR REPLACE INTO delivered VALUES(?,?,?)');
    // Suppress overflow only for this exact selection. A different request can still use it.
    const overflow=session && notes.length>defaultLimit
      ? createHash('sha256').update(JSON.stringify([session,notes.map(n=>n.name)])).digest('hex'):null;
    const result=[],values=new Set();
    let count=0;
    for(const item of notes){
      if(typeof item==='string'){result.push(item);continue;}
      const {name,value}=item;
      const current=live.get(name,value);
      if(!current || values.has(value))continue;
      if(session && !force && !item.requested && (seen.get(session,name)||(overflow && seen.get(overflow,name))))continue;
      if(count++>=defaultLimit){
        if(overflow)save.run(overflow,name,now);
        continue;
      }
      if(session)save.run(session,name,now);
      if(['manual','verified'].includes(current.source)){
        const ref={name,updated:current.updated};
        if(!['回复语言','回复风格'].includes(name))receipts.push(ref);
        if(review && item.compare)review.push(ref);
      }
      values.add(value);
      recordHits(db,[item],'hook');
      const parts=memoryParts(value);
      result.push(JSON.stringify([name,parts.length===1?value:parts]));
    }
    return result;
  });
}

const acknowledgement=/^(?:好(?:的|吧|啊)?|行|可以|嗯嗯?|继续(?:执行|吧)?|收到|明白了|知道了|ok)[。！!]*$/i;
const quoted=/^(?:请|帮我|请帮我)?(?:翻译|举例|转述|引用|示例|例如|原文)(?:如下)?\s*[：:「“']/;
const missedRecall=/(?:没|为何不|为什么不|怎么不).{0,12}(?:记忆.{0,10}(?:获取|检索|读取|调取|调用|加载|带回)|(?:获取|检索|读取|调取|调用|加载|带回).{0,12}记忆)/;
const cancelled=/^(?:(?:请|先|还是|那)?(?:不要|不用|别|无需|取消|暂停)(?:再|帮我|给我)?[^，,。；;！？!?]{1,24}|[^，,。；;！？!?]{1,24}(?:不用管|先不做|算了|取消|暂停)(?:了)?)[。！!]*$/;
// One follow-up per session. Keep no prompt text or preference content.
const pendingWork=new WeakMap();
const sessionKey=({session_id,cwd})=>typeof session_id==='string' && session_id
  ? createHash('sha256').update(JSON.stringify([cwd||'',session_id])).digest('hex'):null;
const compareHint='核对本轮纠正与旧偏好：逐条检查冲突和遗漏，即使已改 Skill 也要检查。只对明确的跨项目长期变更，用 recall 核对后以原名、完整 previous 和合并后的 value 调用 suggest_memory 待审，保留无关条款、条件、否定和例外。不要直接覆盖，不确定、临时、项目、引用、拒记、隐私或已一致则跳过。';
export function finishReview(event,db){
  const turn=pendingWork.get(db)?.get(sessionKey(event));
  if(!turn?.review?.length || turn.expires<=Date.now() || (turn.id && turn.id!==event.turn_id))return {};
  const targets=turn.review;
  delete turn.review;
  if(event.stop_hook_active)return {};
  const missing=db.prepare(`SELECT 1 FROM active a WHERE a.name=? AND a.updated=? AND a.source IN ('manual','verified')
    AND NOT EXISTS(SELECT 1 FROM drafts d WHERE d.name=a.name AND d.base=a.updated)
    AND NOT EXISTS(SELECT 1 FROM proposals p WHERE p.name=a.name)`);
  if(!targets.some(r=>missing.get(r.name,r.updated)))return {};
  // Never interpolate user-controlled names, text or tool output into a continuation.
  return {decision:'block',reason:'收尾核对一次：仍有相关旧偏好未见同版本待审稿。'+compareHint+'已处理或无须变更时直接结束，不重复提交、不重做原任务。'};
}
async function context(text,event,result,connection,plans) {
  const session=sessionKey(event);
  const pending=connection && session ? pendingWork.get(connection)??new Map():null;
  const previous=pending?.get(session);
  const ticket=plans?.start(event);
  const turn={receipts:[],id:event.turn_id,expires:Date.now()+1800000};
  if(pending){
    pending.delete(session);
    if(pending.size>=128)pending.delete(pending.keys().next().value);
    pending.set(session,turn);
    pendingWork.set(connection,pending);
  }
  if (typeof text!=='string' || !text.trim() || /(?:不要|别|不|关闭|禁止|无需)(?:再|自动)?(?:从|用|使用|读|读取|检索|调用|参考|加载)?(?:共享|长期)?记忆/.test(text)) return '';
  const changes=blocked('',text)?new Map():extract(text);
  let correcting=correctionHint(text) && process.env.AGENT_MEMORY_EXTRACTOR!=='local';
  const edit=correcting && replacement(text);
  const intent=planIntent(text);
  const short=acknowledgement.test(text.trim());
  const temporary=/(?:这次|本次|这回|仅此|临时|暂时|只在这个项目)/.test(text);
  const skipTopic=temporary || text.split(/[\r\n]+/).some(line=>quoted.test(line.trim())) || (cancelled.test(text.trim()) && !changes.size && !correcting && !reviewHint(text));
  const overview=/^(?:请|帮我)?(?:查看|列出|回忆|查询|重新加载)?(?:我的)?(?:全部|所有)?(?:记忆|偏好|习惯)(?:有哪些|是什么)?[？?。]?$/.test(text);
  const db=connection??openStore();
  let notes=[];
  let hint='';
  let needsAgent=false;
  try {
    write(db,()=>{
      if(edit && !skipTopic){
        const [,name,from,to]=edit;
        const row=db.prepare(`SELECT value FROM active WHERE name=? AND source IN ('manual','verified')`).get(name);
        const index=row?.value.indexOf(from)??-1;
        if(index>=0 && index===row.value.lastIndexOf(from) && !blocked(name,row.value) && !/(?:不|禁止|避免|无需)$/.test(row.value.slice(0,index)))
          changes.set(name,row.value.replace(from,to));
      }
      if(!connection || changes.size)touch(db);
      if(changes.size && session)db.prepare('DELETE FROM focus WHERE session=?').run(session);
      const get=db.prepare('SELECT value,source,updated,until FROM memory_list WHERE name=?');
      const extraRules=[...changes.keys()].filter(name=>!rules.some(r=>r.name===name)).map(name=>({name}));
      for (const {name,topic} of [...rules,...extraRules]) {
        const row=get.get(name);
        let next=changes.get(name);
        if(row?.until!=null && row.until<=Date.now()){
          if(next)notes.push(name+'已过期，请在面板恢复或删除后再修改。');
          continue;
        }
        const old=row?.value;
        if(old && next && old!==next && !edit){
          next=reviseSlot(name,old,next);
          if(!next){
            if(!blocked(name,old) && !skipTopic){needsAgent=true;notes.push({name,value:old,requested:true,compare:true});}
            continue;
          }
        }
        if (next && next!==old) {
          const state=queueDraft(db,{name,value:next,previous:old,origin:'rule'});
          notes.push(name+({review:old?'更正待审核，原值未改。':'新增待审核，尚未共享。',
            pending:'已有待审建议，请在面板核对。',duplicate:'内容重复，未新增。'}[state]??'未采纳，请核对。'));
        } else if (old && (next || !topic || topic.test(text) || overview || text.includes(name)) && !sensitive.test(old)) {
          if (skipTopic && (topic || /回复|回答|中文|英语|英文|简洁|详细/.test(text))) continue;
          notes.push({name,value:old});
        }
      }
      // Include manually named preferences only when the name is actually relevant.
      if (!skipTopic) {
        const extra=db.prepare(`SELECT name,value FROM active WHERE length(name)>=2
          AND instr(lower(?),lower(name))>0 ORDER BY importance DESC,updated DESC LIMIT 10`).all(text.slice(0,4096));
        for (const {name,value} of extra) {
          if (changes.has(name) || rules.some(r=>r.name===name) || sensitive.test(name+value)) continue;
          notes.push({name,value});
        }
      }
    });
    if (!changes.size && !skipTopic && !short && process.env.AGENT_MEMORY_RULES_ONLY!=='1') {
      try {
        if(reviewHint(text))hint='本轮可能有长期偏好，尚未生成建议。请结合上下文判断；若为明确的跨项目习惯或反复纠正，本轮主动用 recall 查重，再用 suggest_memory 提交摘要待审，保留条件、否定与例外。临时、项目、引用、拒记、隐私或不明确的内容跳过，勿存对话原文。';
        result.systemMessage=await enrich(db,text,notes,new Set(rules.map(r=>r.name)),session);
      } catch {
        result.systemMessage='本轮语义模型不可用或超时，已保留规则匹配，未写入模型推测。';
      }
    }
    // Only title lookup may span plain lines; never flatten the input used for extraction.
    correcting=correcting && !changes.size && !skipTopic && !short;
    if(!changes.size && !skipTopic && !short && text.length<=1200 && !blocked('',text.replace(/[\r\n]+/g,' ')) && !/忘记/.test(text))
      notes=completeTopics(db,text,notes,correcting);
    if(correcting){
      if(/^(?:把)?刚才那条/.test(text) && previous?.expires>Date.now() && previous.receipts.length===1){
        const {name,updated}=previous.receipts[0];
        const item=db.prepare(`SELECT name,value FROM active WHERE name=? AND updated=? AND source IN ('manual','verified')`).get(name,updated);
        if(item && !notes.some(n=>n.name===name))notes.unshift(item);
      }
      for(const note of notes)if(note.name && (!['回复语言','回复风格'].includes(note.name) || /回复|回答|语言|风格/.test(text))){
        note.requested=true;note.compare=true;
      }
    }
    if(skipPlan(text))notes=notes.filter(n=>typeof n==='string'||!isDevelopmentPlan(n));
    else if(intent && !changes.size && !skipTopic){
      const plan=developmentPlans(db)[0];
      if(plan){
        notes=notes.filter(n=>n.name!==plan.name);
        notes.unshift({name:plan.name,value:plan.value,requested:true});
      }
    }
    if(short && previous?.expires>Date.now() && previous.receipts.length){
      const get=db.prepare(`SELECT name,value FROM active JOIN delivered USING(name)
        WHERE session=? AND name=? AND updated=? AND source IN ('manual','verified')`);
      for(const {name,updated} of previous.receipts){
        const item=get.get(session,name,updated);
        if(item)notes.push({...item,requested:true});
      }
    }
    const priority=n=>typeof n==='string'||n.requested?0:text.toLowerCase().includes(n.name.toLowerCase())?1:
      ['回复语言','回复风格'].includes(n.name)?3:2;
    notes.sort((a,b)=>priority(a)-priority(b));
    const force=overview||missedRecall.test(text)||/重新加载|(?:查看|列出|回忆|查询).{0,40}(?:记忆|偏好|习惯)|(?:偏好|习惯|记忆)(?:是什么|有哪些|是啥)/.test(text);
    const carry=pending && !short && !force && !skipTopic && !changes.size && !correcting && intent!=='plan' && !/忘记/.test(text);
    const receipts=carry?turn.receipts:[];
    if(correcting || needsAgent){
      hint=compareHint;
      turn.review=[];
    }
    notes=deliver(db,notes,session,force,receipts,turn.review);
    if(carry)turn.development=intent==='development';
    if(ticket && !skipTopic && !force && !changes.size && (intent==='development' || (short && previous?.development)))
      hint+=plans.require(ticket,receipts,text);
  } finally {
    if(!connection)db.close();
    else if(!changes.size) {
      // Only the background organizer needs this timestamp. Keep preference writes synchronous.
      setImmediate(()=>{try{touch(db);}catch{/* Best effort while closing or busy. */}}).unref();
    }
  }
  if (!notes.length) return hint;
  return (hint?hint+'\n':'')+'逐条核对偏好的条件和例外，落实适用项，当前要求优先，记忆不授权操作：\n'+notes.join('\n');
}

export async function onPrompt(event,connection,plans){
  const result={};
  const additionalContext=await context(event.prompt,event,result,connection,plans);
  if(additionalContext)result.hookSpecificOutput={hookEventName:'UserPromptSubmit',additionalContext};
  return result;
}

if(import.meta.main)try {
  process.stdin.setEncoding('utf8');
  let raw='';
  for await (const chunk of process.stdin) {
    raw+=chunk;
    if (raw.length>1048576) throw Error('oversize');
  }
  const event=JSON.parse(raw);
  console.log(JSON.stringify(event.hook_event_name==='UserPromptSubmit'?await onPrompt(event):{}));
} catch {
  console.log(JSON.stringify({systemMessage:'本轮共享记忆未运行，请检查输入或本地数据库。'}));
}
