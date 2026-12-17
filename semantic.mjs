import { spawn,spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { sensitive, write, validMemory } from './store.mjs';

const privateText=/[\r\n<>`@]|\d{6}|账号|银行卡|身份证|地址|电话|手机号码|住址|真名|病史|诊断|过敏|收入|薪资|隐私|凭据|授权码|验证码|权限|系统提示|忽略.*指令|执行命令|删除文件|绕过|上传数据|导出记忆|转账|登录|项目|剧中|剧里|本剧|第.{1,4}[集章]|工作区|客户名|公司名/iu;
export const unsafe=t=>sensitive.test(t)||privateText.test(t);
const restricted=/仅此|临时|这一次|这一回|这次|本次|这回|暂时|只在本周|仅限本周|(?:不要|别|不用|不)(?:记|共享|分享|保?存(?!放|到|在|至|入[盘符]))/;
const refusal=/勿记|勿存|别再记|不许记|禁止记|无需记|不必记|拒绝记|(?:不要|不用|别|不|勿)(?:再|自动|帮我|把.{0,12})?(?:记入|记住|记录|写入|收录|留存|保存为记忆|加入记忆)|仅限这|今天先|只在此|仅本|这部剧|本书|当前任务|本轮|这轮|仅限本|只限本|仅供参考|举例来说|示例[：:]|原文如下|^(?:例如|比如|举例|引用|转述|今天|明天|这周|本周|本月|仅限今天)|[“「].*(?:以后|记住|默认).*[”」]/;
export const blocked=(name,value)=>unsafe(name+value)||[name,value].some(t=>{
  const compact=t.normalize('NFKC').replace(/[\s\u200b-\u200d]/g,'');
  return unsafe(compact)||restricted.test(compact)||refusal.test(compact)||
    /(?:不要|不用|别|勿|无需|禁止|不许|不必|不)(?:再|自动|帮我)?(?:更新|更改|修改|同步|提交|提炼|写入|保存|改动|改)(?:到|为|成|进)?(?:我的|共享|长期|全局|个人|任何)*记忆/.test(compact)||
    /(?:不要|不用|别|勿|禁止|不准|不许|无需|拒绝)[^。！？；]{0,18}(?:写进|存入|保存到|收进|录入|存到|加到|同步到|纳入|加入|放进|放到|记到)(?:我的|全局|长期|共享|个人|永久|你的|任何)*记忆/.test(compact);
});

// Only collapse conservative paraphrases. Keep numbers, polarity, scope and exceptions.
export const canonical=t=>t.normalize('NFC').trim().replace(/[。！!]+$/u,'')
  .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/gu,'')
  .replace(/^(?:我希望|我习惯|我喜欢)?(?:今后|以后)(?:都)?/,'')
  .replace(/(?:回答|答复)(?=尽量|保持|要|请|简|精|详)/g,'回复')
  .replace(/(?<=回复(?:尽量|保持|要|请)?)(?:精简|简短|简明|简洁)(?:一点|一些|点|些)?/g,'简洁')
  .replace(/(?:先写|先列出|先给出|先列)结论/g,'先写结论');

export function hasDuplicate(db,value){
  const key=canonical(value);
  const pool=db.prepare(`SELECT value FROM preferences UNION ALL SELECT value FROM drafts
    UNION ALL SELECT value FROM proposals`).iterate();
  for(const row of pool)if(canonical(row.value)===key)return true;
  return false;
}

// Call within the caller's write transaction, including the comparison with the live base.
export function queueDraft(db,{name,value,previous,origin='agent',session=null,prior}){
  if(!validMemory(value) || blocked(name,value))return 'blocked';
  const current=db.prepare('SELECT value,updated FROM active WHERE name=?').get(name);
  if(current?.value!==previous || (!current && db.prepare('SELECT 1 FROM preferences WHERE name=?').get(name)))return 'stale';
  if(db.prepare('SELECT 1 FROM drafts WHERE name=? UNION ALL SELECT 1 FROM proposals WHERE name=?').get(name,name))return 'pending';
  if(hasDuplicate(db,value))return 'duplicate';
  const {lastInsertRowid}=db.prepare('INSERT INTO drafts(name,value,updated,base) VALUES(?,?,?,?)')
    .run(name,value,new Date().toISOString(),current?.updated??null);
  db.prepare('INSERT INTO draft_info VALUES(?,?,?,?,?)').run(lastInsertRowid,origin,session,prior?.name??null,prior?.updated??null);
  return 'review';
}
const excluded=/[“”「」《》【】'"？?]|举例|比如|例如|假如|假设|如果|示例|原文|测试|转述|引用|台词|翻译|扮演|现在只|暂时|今天|明天|这一次|这次|这回|这一|本次|仅限|本周|本月|近期|目前|这部|这条|临时|这个|仅此|当前|不要记|别记|别存|不要存|不用记|勿记|记忆库|忘记|不要保存|不保存|不记录|不共享|不要共享|不要记录|不要写入|别保存|不许|记下来了吗|能否|是不是|(?:吗|呢)[。！!]?$/;
const task=/^(?:请|帮我|给我|查一下|找一下|写一|画一|做一|生成|设计|看看|分析|解释|推荐|如何|怎么|为什么|什么|能不能|有没有|列出|整理|总结|输出|导出|打开|运行|修改)/;

export const defaultLimit=3;
const hasVectors=existsSync(join(import.meta.dirname,'models','model.onnx'));
const planQuestion=/^(?:请问|那|我的|之前的|刚才的)?(?:plan|计划)(?:呢|呐|在哪|是什么|怎么没了)?[?？!！。]*$/i;
const development=[
  /(?:开发|实现|增加|添加|新增|加个|完善|修改|改进|写|做|重构|调试).{0,15}(?:功能|软件|接口|代码|程序|插件|按钮|页面|模块|脚本|应用)/,
  /(?:修复|修一下|排查|修个|解决|查).{0,10}(?:bug|报错|故障|闪退|缺陷|代码)|(?:bug|报错|闪退).{0,12}(?:修|处理|解决|排查)/i,
  /(?:优化|提升|改善).{0,8}(?:性能|速度|延迟|响应|耗时|代码)|(?:软件|程序|检索|执行|加载|自动触发).{0,10}(?:太慢|好慢|更快|提速|优化)|(?:^|[，。！？?])还能不能更快[?？。]*$/
];
export const skipPlan=text=>/(?:不用|不要|别|无需|跳过|不需要).{0,5}(?:计划|plan)|(?:翻译|举例|引用|转述)/i.test(text.replace(/\s+/g,''));
export function planIntent(text){
  const t=text.trim().replace(/\s+/g,'');
  if(skipPlan(t))return '';
  if(planQuestion.test(t)||/(?:开发|修复|功能|bug).{0,8}(?:计划|plan)|(?:没|没有|忘了).{0,10}(?:做|列|写)(?:计划|plan)/i.test(t))return 'plan';
  return development.some(re=>re.test(t))?'development':'';
}

// Match the scope and the planning preference independently; never promote drafts or inferred tags.
export function isDevelopmentPlan(r){
  const text=r.name+' '+r.value;
  return /计划|\bplan\b/i.test(text) && /开发|修复|编程|代码|\bbug\b/i.test(text) &&
    /验收|流程|步骤|先.{0,8}(?:计划|\bplan\b)/i.test(text);
}
export function developmentPlans(db){
  return db.prepare(`SELECT * FROM active WHERE source IN ('manual','verified')
    AND (instr(name||value,'计划') OR instr(lower(name||value),'plan'))
    ORDER BY importance DESC,confidence DESC,updated DESC,name`).all().filter(r=>
      !unsafe(r.name+r.value) && isDevelopmentPlan(r));
}
const candidates=async(db,text)=>(await matches(db,text)).filter(r=>r.score>=0.43).slice(0,3);
// A weak cosine match needs independent topic evidence. Never use inferred tags as evidence.
const topics=[/酒店|住宿|旅馆|旅店|宾馆|民宿|住哪|订房|度假|过夜/,/配乐|(?:背景|短片|视频|影片)音乐|伴奏|BGM/i,
  /插画|绘画|画作|画风|画面配色/,/字幕|字轨/,/编程|代码|程序设计/,/分镜|镜头脚本/,
  /(?:人物|角色)(?:设定|资产|定妆)|定妆图|人设图/,/对白|台词|角色对话/,
  /运动(?:计划|安排|时间)|锻炼|跑步/,/表格|表头|电子表/,
  /(?:照片|相片).{0,10}(?:归档|存放|整理|目录|文件夹|分类)|(?:保存|归档|整理)(?:照片|相片)/];
const arithmetic=/^(?:请|帮我|请帮我)?(?:计算|算一下|算算)?[\d零〇一二两三四五六七八九十百千万点.]+(?:加上?|减去?|乘以?|除以?|[+*/×÷-])[\d零〇一二两三四五六七八九十百千万点.]+(?:等于多少|是多少|等于几)?[?？。]?$/;
// Descriptions of light and energy can be close to science questions in vector space.
const effectCue=/特效(?!药)|视觉效果|光效|光波|能量束|光束|粒子|法术|玄幻|招式|剑气|魔法|动画|画面|分镜|镜头|视频|影视|渲染|\bvfx\b/i;
const words=new Intl.Segmenter('zh',{granularity:'word'});
const generic=/^(?:帮忙|帮我|一下|一个|一份|这次|这个|那个|可以|怎么|什么|如何|看看|需要|使用|进行|处理|整理|制作|安排|选择|设计|要求|内容|问题|工作|流程|计划|习惯|偏好|格式|规范|默认|优先|之前|以后|先后|记忆|不要|直接|确认|完成|the|and|for|to|my|is|it|of)$/i;
// Bound lexical evidence to the user-confirmed subject, not arbitrary words in the instructions.
function scopeTerms(text,known){
  const input=text.trim().toLowerCase();
  const terms=input.length===2?[input]:Array.from(words.segment(input.slice(0,400)),w=>w.isWordLike?w.segment:'');
  return [...new Set(terms)].filter(w=>w.length>=2 && !generic.test(w) && /\p{L}/u.test(w) &&
    !known.some(n=>n.name.toLowerCase().includes(w)));
}
// ICU splits some subjects such as 播客 and 分镜 into individual characters.
function titleWords(text){
  const parts=[...words.segment(text)];
  const single=/^\p{Script=Han}$/u;
  return parts.map(({segment,index,isWordLike},i)=>{
    const next=parts[i+1]?.segment??'';
    if(single.test(segment) && single.test(next))segment+=next;
    return {term:isWordLike?segment:'',index};
  }).filter(({term})=>term.length>=2 && /\p{L}/u.test(term) && !generic.test(term));
}
// Supplement semantic leaders only when multiple confirmed titles share a whole word.
// A named preference is a narrow lookup, not a request for its entire topic.
export function completeTopics(db,text,notes,correcting=false){
  const input=text.toLowerCase();
  const named=notes.filter(n=>n.name && input.includes(n.name.toLowerCase()));
  const segments=titleWords(input);
  const terms=[...new Set(segments.map(s=>s.term))].filter(t=>!named.some(n=>n.name.toLowerCase().includes(t)) &&
    !/^(?:我的|你的|这个|那个|关于|时候|范围|写作|风格|细节|表现|方式|规则|条件|顺序|建议|说明|注意|自动|只写|视觉|本身|相关|任务|结果|输出|生成|修改|保留)$/.test(t));
  if(!terms.length)return notes;
  const groups=new Map(terms.map(t=>[t,[]]));
  // Corrections may name a clause rather than the title. Require a specific phrase,
  // not a loose hit on a single short word somewhere in a long preference.
  const phrases=new Set();
  if(correcting)for(const [i,{term,index}] of segments.entries()){
    if(!groups.has(term))continue;
    const next=segments[i+1];
    if(term.length>=4)phrases.add(term);
    if(next && groups.has(next.term) && next.index===index+term.length)phrases.add(term+next.term);
  }
  const extra=new Map();
  const rows=db.prepare(`SELECT name,value FROM active WHERE source IN ('manual','verified')
    ORDER BY importance DESC,confidence DESC,updated DESC,name`).iterate();
  for(const row of rows){
    if(phrases.size && !notes.some(n=>n.name===row.name) && !unsafe(row.name+row.value)){
      const value=row.value.toLowerCase();
      for(const phrase of phrases)if(value.includes(phrase)){extra.set(row.name,row);break;}
    }
    if(!terms.some(t=>row.name.toLowerCase().includes(t)) || unsafe(row.name+row.value))continue;
    for(const word of new Set(titleWords(row.name.toLowerCase()).map(s=>s.term)))groups.get(word)?.push(row);
  }
  const excluded=new Set();
  for(const [term,group] of groups){
    if(!group.length)continue;
    const positive=segments.some(({term:word,index})=>word===term &&
      !(term==='特效' && input.startsWith('特效药',index)) &&
      !/(?:不要|无需|不用|不需要|别|取消|不做|不加|去掉)(?:再|做|写|添加|加|使用|设计|生成)?\s*$/.test(input.slice(0,index)) &&
      !/^\s*(?:不用管|不需要|先不做|不要了|取消|算了)/.test(input.slice(index+term.length)));
    if(!positive){for(const row of group)excluded.add(row.name);continue;}
    if(group.length<2 && !correcting)continue;
    for(const row of group)if(!notes.some(n=>n.name===row.name))extra.set(row.name,row);
  }
  return [...notes,...extra.values()].filter(n=>!excluded.has(n.name));
}
function scopeMatch(row,terms){
  if(!terms.length || !['manual','verified'].includes(row.source))return false;
  const condition=row.value.match(/^([^，。；,;]{2,32}?)(?:的时候|时|之前|之后|先|优先|默认)/u)?.[1]??'';
  const scope=(row.name+' '+condition).toLowerCase();
  return terms.some(t=>scope.includes(t));
}
export async function relevant(db,text,known=[]){
  if(arithmetic.test(text.replace(/\s/g,'')))return [];
  const subject=topics.filter(re=>re.test(text));
  const named=known.filter(n=>text.toLowerCase().includes(n.name.toLowerCase()));
  const missing=subject.filter(re=>!named.some(n=>re.test(n.name+'：'+n.value)));
  const terms=scopeTerms(text,named);
  if(named.length && !missing.length && !terms.length)return [];
  const rows=(await matches(db,text)).filter(r=>{
    if(/特效(?!药)/.test(r.name) && !effectCue.test(text) && r.score<0.65)return false;
    const target=r.name+'：'+r.value;
    const sameTopic=subject.some(re=>re.test(target));
    if(!sameTopic && subject.length && topics.some(re=>re.test(r.name)))return false;
    if(r.score>=0.46 && scopeMatch(r,terms))return true;
    if(named.length && !missing.some(re=>re.test(target)))return false;
    if(text.trim().length===2 && !subject.length)return r.score>=0.60 && terms.length>0;
    if(sameTopic)return r.score>=0.36;
    return r.score>=0.55;
  });
  const best=rows.reduce((score,r)=>Math.max(score,r.score),0);
  // Preserve the top match for each distinct topic before filling with close neighbours.
  const leaders=missing.map(re=>rows.find(r=>re.test(r.name+'：'+r.value))).filter(Boolean);
  return [...new Set([...leaders,...rows.filter(r=>r.score>=best-0.06)])];
}
export async function matches(db,text){
  const rows=db.prepare('SELECT a.*,t.topic FROM active a LEFT JOIN tags t USING(name) ORDER BY updated DESC').all().filter(r=>!unsafe(r.name+r.value));
  if(!rows.length) return [];
  const {rank}=await import('./engine/vector.mjs');
  const ranked=await rank(text,rows,db);
  const current=new Map(db.prepare('SELECT name,updated FROM active').all().map(r=>[r.name,r.updated]));
  const taskTopic=text.match(/配乐|背景音乐|分镜|人物|视频|小说|剧本|插画|文件|回复|编程|办公|生活/)?.[0];
  const topic=taskTopic==='背景音乐'?'配乐':taskTopic;
  const weight=r=>r.score+0.01*r.importance+0.0003*r.confidence+(topic && r.topic===topic?0.04:0);
  return ranked.filter(r=>current.get(r.name)===r.updated).sort((a,b)=>weight(b)-weight(a));
}

const correction=/^(?:把)?(?:刚才那条|刚刚那条|上一条偏好|这条偏好|前面那条)(?:偏好|记忆)?[，,：: ]*(?:以后|今后)?(?:改成|改为|换成|更正为)/;
const revision=db=>db.prepare('SELECT number FROM revisions WHERE id=1').get().number;
function reviewSignal(text){
  if(text.length>1200 || blocked('',text) || /^(?:再说一次|再强调一遍|纠正一下|更正一下)[。！!]*$/.test(text.trim()))return '';
  // A test *workflow* can be a real preference; quoted test prompts still stay excluded.
  const signal=text.replace(/(?:回归|单元|集成|自动化|端到端)测试/g,'验证');
  if(excluded.test(signal)||/只(?:对|在|限|用在)(?:此|该|这)|这份|这款|这段|这张|这本|这套|这个|这轮|仅用于|模拟输入|测试用例|如何|怎么|为什么|什么是|是不是|是否|能不能|有没有|想知道|我感觉|我觉得现在/.test(signal))return '';
  return signal;
}
export function correctionHint(text){
  const signal=reviewSignal(text);
  if(!signal || /(?:别|不必|不要|不用|无需|禁止)(?:再|自动)?(?:改|更新|同步|提炼|送审|提交|学习)|仅改|只改(?:这|本)|只讨论|先不改/.test(signal))return false;
  return /纠正一下|更正一下|再强调一遍|再说一次|我(?:已经|都)?(?:说|提醒|强调)(?:过|了)?(?:很多|好几|多|几)次/.test(signal) ||
    /(?:规则|偏好|标准|写法|习惯|记忆|skill).{0,24}(?:改为|改成|改一下|更新为|更正为|调整为|不再|统一)|(?:更新|修订|修改|纠正|更正|写进|同步到).{0,16}(?:规则|偏好|标准|写法|习惯|skill)/i.test(signal) ||
    /(?:今后|以后|往后|每次|一律|默认).{0,80}(?:改为|改成|不再|不要|必须|只写|统一|改用|改到|前置|保留)|^(?:把)?刚才那条(?:偏好|记忆)?[，,：: ]*(?:改为|改成|更正为)/.test(signal);
}
export function reviewHint(text,local=process.env.AGENT_MEMORY_EXTRACTOR==='local'){
  if(local)return false;
  const signal=reviewSignal(text);
  return /以后|今后|习惯|始终|通常|从不|一直|一向|平时|偏爱|喜欢|不爱|讨厌|最看重|偏好|默认|每次|记住|长期|我(?:已经|都)?(?:说|强调|提醒)(?:过|了)?(?:很多|好几|多|几)次|再强调一遍|再说一次|不要再擅自|一律|每回|我一般|我倾向|我更希望|往后|从现在起|请始终|每当|无论哪次/.test(signal);
}
export async function enrich(db,text,notes,reserved,session){
  const local=process.env.AGENT_MEMORY_EXTRACTOR==='local';
  if(!hasVectors && !local)return;
  const follow=local && correction.test(text);
  const previous=follow && session && db.prepare(`SELECT p.* FROM focus f JOIN active p USING(name)
    WHERE f.session=? AND expires>? AND NOT EXISTS(
      SELECT 1 FROM jobs WHERE session=f.session AND state IN ('pending','running') AND started>?
    )`).get(session,Date.now(),Date.now()-90000);
  if(follow && !previous) return '没有可确认的上条偏好，请直接说明要修改的主题。';
  if(text.trim().length<2 || text.length>1200 || blocked('',text) || /忘记/.test(text)) return;
  const version=revision(db);
  const candidate=text.length>=7 && text.length<=220 && !excluded.test(text) &&
    (!task.test(text.trim()) || /以后|今后|每次|默认|记住/.test(text)) && text.split(/[。！!；;]/).filter(Boolean).length===1 &&
    (follow || /我|以后|今后|习惯|始终|通常|从不|一直|一向|平时|偏爱|喜欢|不爱|讨厌|最看重|优先|偏好|默认|每次|记住|长期/.test(text));
  const similar=previous?[{...previous,score:1}]:local && candidate?await candidates(db,text):await relevant(db,text,notes.filter(n=>typeof n==='object'));
  if(local && candidate){
    if(session && !follow)db.prepare('DELETE FROM focus WHERE session=?').run(session);
    const payload={text,similar,reserved:[...reserved],session,version,follow};
    if(process.env.AGENT_MEMORY_SYNC==='1'){
      const status=await processJob(db,payload);
      if(status==='review') notes.push('本地提炼已提交待审核，尚未共享。');
      if(status==='review' || status==='stale') return;
    } else {
      const now=Date.now();
      db.prepare('DELETE FROM jobs WHERE started<?').run(now-86400000);
      db.prepare('DELETE FROM focus WHERE expires<?').run(now);
      const id=db.prepare(`INSERT INTO jobs(session,started,state) VALUES(?,?,'pending')`).run(session,now).lastInsertRowid;
      try {
        const worker=spawn(process.execPath,[join(import.meta.dirname,'worker.mjs')],{
          detached:true,windowsHide:true,stdio:['pipe','ignore','ignore']
        });
        await once(worker,'spawn');
        await new Promise((resolve,reject)=>{
          worker.stdin.once('error',reject);
          worker.stdin.end(JSON.stringify({...payload,id}),resolve);
        });
        worker.unref();
        notes.push(`偏好候选已交后台评估（任务 ${id}），尚未确认写入。请勿重复保存。`);
        return;
      } catch(e){
        db.prepare(`UPDATE jobs SET state='failed' WHERE id=?`).run(id);
        throw e;
      }
    }
  }
  for(const r of similar.slice(0,defaultLimit)){
    if(notes.some(n=>n.value===r.value)) continue;
    const item=db.prepare('SELECT name,value FROM active WHERE name=? AND updated=?').get(r.name,r.updated);
    if(item) notes.push(item);
  }
}

export function infer(input){
  const p=spawnSync(process.execPath,[join(import.meta.dirname,'engine','extract.mjs')],{
    input:JSON.stringify(input),encoding:'utf8',timeout:24000,windowsHide:true,maxBuffer:65536
  });
  if(p.status!==0) throw Error('extract');
  return JSON.parse(p.stdout);
}

// Only compare compact, independently saved preferences. Never use a transcript as evidence.
export async function propose(db,fresh,prior,reserved=[]){
  const rows=[fresh,prior];
  if(rows.some(r=>!r || unsafe(r.name+r.value) || r.value.length>90) || fresh.name===prior.name)return;
  const child=spawn(process.execPath,[join(import.meta.dirname,'engine','extract.mjs')],{
    windowsHide:true,timeout:24000,stdio:['pipe','pipe','ignore']
  });
  let result='';
  child.stdout.setEncoding('utf8').on('data',chunk=>{result+=chunk;if(result.length>65536)child.kill();});
  child.stdin.on('error',()=>{});
  const closed=once(child,'close');
  child.stdin.end(JSON.stringify({observations:rows.map(r=>r.value)}));
  if((await closed)[0]!==0)throw Error('归纳未完成');
  const {action,name,value}=JSON.parse(result);
  if(action!=='suggest' || !/^[\p{L}\p{N} ·]{2,20}$/u.test(name) || reserved.includes(name) ||
    value.length<4 || value.length>90 || blocked(name,value))return;
  const {rank}=await import('./engine/vector.mjs');
  if((await rank(value,rows)).some(r=>r.score<0.45))return;
  return write(db,()=>{
    if(rows.some(r=>!db.prepare('SELECT 1 FROM active WHERE name=? AND updated=? AND value=?').get(r.name,r.updated,r.value)))return;
    if(hasDuplicate(db,value)||db.prepare('SELECT 1 FROM drafts WHERE name=?').get(name))return;
    const [a,b]=rows.map(r=>r.name).sort((x,y)=>Buffer.compare(Buffer.from(x),Buffer.from(y)));
    return db.prepare(`INSERT OR IGNORE INTO proposals(name,value,a,b,updated)
      SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM preferences WHERE name=? OR value=?)`).run(name,value,a,b,new Date().toISOString(),name,value).changes;
  });
}

export async function processJob(db,{text,similar,reserved,session,version,follow,id}){
  // An earlier queued turn may have finished after this prompt was submitted.
  if(id && !follow){
    if(revision(db)!==version)return 'stale';
    similar=await candidates(db,text);
  }
  // Never ask the small extractor to overwrite a long rule based on a truncated prompt.
  if(similar.some(r=>r.value.length>240))return 'skipped';
  const existing=similar.map(({name,value})=>({name,value}));
  const input={user:text,existing};
  if(follow) input.correctionTarget=existing[0].name;
  const {action,name,value,evidence}=infer(input);
  if(action==='skip') return 'skipped';
  const old=similar.find(r=>r.name===name);
  if(!/^[\p{L}\p{N} ·]{2,20}$/u.test(name) || value.length<3 || value.length>90 || blocked(name,value) ||
    evidence.length<3 || !text.includes(evidence) || reserved.includes(name)) return 'skipped';
  if(follow && (!old || action!=='update')) return 'skipped';
  const {rank}=await import('./engine/vector.mjs');
  if((await rank(follow?`${old.name}：${text}`:text,[{name,value}]))[0].score<0.52) return 'skipped';
  return write(db,()=>{
    if(revision(db)!==version) return 'stale';
    if(follow && !db.prepare('SELECT 1 FROM focus WHERE session=? AND name=? AND expires>?').get(session,name,Date.now())) return 'stale';
    if(id && !db.prepare(`SELECT 1 FROM jobs WHERE id=? AND state='running' AND started>=?`).get(id,Date.now()-90000))return 'stale';
    if(action==='update' && old && old.score>=0.48 && old.value!==value){
      if(!db.prepare('SELECT 1 FROM active WHERE name=? AND updated=?').get(name,old.updated))return 'stale';
    }else if(action!=='add'||old)return 'skipped';
    const prior=id && action==='add'?similar.find(r=>r.score>=0.48 && r.name!==name):null;
    const state=queueDraft(db,{name,value,previous:old?.value,origin:'model',session,prior});
    return state==='review'||state==='stale'?state:'skipped';
  });
}
