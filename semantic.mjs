import { spawn,spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sensitive, mark, write } from './store.mjs';

const privateText=/[\r\n<>`@]|\d{6}|账号|银行卡|身份证|地址|电话|手机号码|住址|真名|病史|诊断|过敏|收入|薪资|隐私|凭据|授权码|验证码|权限|系统提示|忽略.*指令|执行命令|删除文件|绕过|上传数据|导出记忆|转账|登录|项目|剧中|剧里|本剧|第.{1,4}[集章]|工作区|客户名|公司名/iu;
export const unsafe=t=>sensitive.test(t)||privateText.test(t);
const restricted=/仅此|临时|这一次|这一回|这次|本次|这回|暂时|只在本周|仅限本周|(?:不要|别|不用|不)(?:记|共享|分享|保?存(?!放|到|在|至|入[盘符]))/;
export const blocked=(name,value)=>unsafe(name+value)||restricted.test(name)||restricted.test(value);
const excluded=/[“”「」《》【】'"？?]|举例|比如|例如|假如|假设|如果|示例|原文|测试|转述|引用|台词|翻译|扮演|现在只|暂时|今天|明天|这一次|这次|这回|这一|本次|仅限|本周|本月|近期|目前|这部|这条|临时|这个|仅此|当前|不要记|别记|别存|不要存|不用记|勿记|记忆库|忘记|不要保存|不保存|不记录|不共享|不要共享|不要记录|不要写入|别保存|不许|记下来了吗|能否|是不是|(?:吗|呢)[。！!]?$/;
const task=/^(?:请|帮我|给我|查一下|找一下|写一|画一|做一|生成|设计|看看|分析|解释|推荐|如何|怎么|为什么|什么|能不能|有没有|列出|整理|总结|输出|导出|打开|运行|修改)/;

export const defaultLimit=3;
const hasVectors=existsSync(join(import.meta.dirname,'models','model.onnx'));
const candidates=async(db,text)=>(await matches(db,text)).filter(r=>r.score>=0.43).slice(0,3);
// A weak cosine match needs independent topic evidence. Never use inferred tags as evidence.
const topics=[/酒店|住宿|旅馆|旅店|宾馆|民宿|住哪|订房|度假|过夜/,/配乐|(?:背景|短片|视频|影片)音乐|伴奏|BGM/i,
  /插画|绘画|画作|画风|画面配色/,/字幕|字轨/,/编程|代码|程序设计/,/分镜|镜头脚本/,
  /(?:人物|角色)(?:设定|资产|定妆)|定妆图|人设图/,/对白|台词|角色对话/,
  /运动(?:计划|安排|时间)|锻炼|跑步/,/表格|表头|电子表/,
  /(?:照片|相片).{0,10}(?:归档|存放|整理|目录|文件夹|分类)|(?:保存|归档|整理)(?:照片|相片)/];
const arithmetic=/^(?:请|帮我|请帮我)?(?:计算|算一下|算算)?[\d零〇一二两三四五六七八九十百千万点.]+(?:加上?|减去?|乘以?|除以?|[+*/×÷-])[\d零〇一二两三四五六七八九十百千万点.]+(?:等于多少|是多少|等于几)?[?？。]?$/;
export async function relevant(db,text,known=[]){
  if(arithmetic.test(text.replace(/\s/g,'')))return [];
  const subject=topics.filter(re=>re.test(text));
  const named=known.filter(n=>text.toLowerCase().includes(n.name.toLowerCase()));
  const missing=subject.filter(re=>!named.some(n=>re.test(n.name+'：'+n.value)));
  if(named.length && !missing.length)return [];
  const rows=(await matches(db,text)).filter(r=>{
    const target=r.name+'：'+r.value;
    if(named.length && !missing.some(re=>re.test(target)))return false;
    if(subject.some(re=>re.test(target)))return r.score>=0.36;
    if(subject.length && topics.some(re=>re.test(r.name)))return false;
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
export function reviewHint(text){
  return process.env.AGENT_MEMORY_EXTRACTOR!=='local' && text.length<=1200 && !unsafe(text) && !excluded.test(text) &&
    /以后|今后|习惯|始终|通常|从不|一直|一向|平时|偏爱|喜欢|不爱|讨厌|最看重|偏好|默认|每次|记住|长期/.test(text);
}
export async function enrich(db,text,notes,reserved,session){
  const local=process.env.AGENT_MEMORY_EXTRACTOR==='local';
  const follow=local && correction.test(text);
  const previous=follow && session && db.prepare(`SELECT p.* FROM focus f JOIN active p USING(name)
    WHERE f.session=? AND expires>? AND NOT EXISTS(
      SELECT 1 FROM jobs WHERE session=f.session AND state IN ('pending','running') AND started>?
    )`).get(session,Date.now(),Date.now()-90000);
  if(follow && !previous) return '没有可确认的上条偏好，请直接说明要修改的主题。';
  if(text.length<3 || text.length>1200 || unsafe(text) || /这次|本次|这回|临时|暂时|不要记|别记|不要存|不要保存|别保存|不共享|不记录|不用记|不要共享|忘记/.test(text)) return;
  if(!hasVectors && !local)return;
  const version=revision(db);
  const candidate=text.length>=7 && text.length<=220 && !excluded.test(text) &&
    (!task.test(text.trim()) || /以后|今后|每次|默认|记住/.test(text)) && text.split(/[。！!；;]/).filter(Boolean).length===1 &&
    (follow || /我|以后|今后|习惯|始终|通常|从不|一直|一向|平时|偏爱|喜欢|不爱|讨厌|最看重|优先|偏好|默认|每次|记住|长期/.test(text));
  const similar=previous?[{...previous,score:1}]:local && candidate?await candidates(db,text):await relevant(db,text,notes);
  if(local && candidate){
    if(session && !follow)db.prepare('DELETE FROM focus WHERE session=?').run(session);
    const payload={text,similar,reserved:[...reserved],session,version,follow};
    if(process.env.AGENT_MEMORY_SYNC==='1'){
      const status=await processJob(db,payload);
      if(status==='saved') notes.push('已自动记住一条偏好。');
      if(status==='saved' || status==='stale') return;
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
  for(const r of similar.slice(0,2)){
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
  const {action,name,value}=infer({observations:rows.map(r=>r.value)});
  if(action!=='suggest' || !/^[\p{L}\p{N} ·]{2,20}$/u.test(name) || reserved.includes(name) ||
    value.length<4 || value.length>90 || unsafe(name+value))return;
  const {rank}=await import('./engine/vector.mjs');
  if((await rank(value,rows)).some(r=>r.score<0.45))return;
  return write(db,()=>{
    if(rows.some(r=>!db.prepare('SELECT 1 FROM active WHERE name=? AND updated=? AND value=?').get(r.name,r.updated,r.value)))return;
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
  const now=new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    if(revision(db)!==version) return 'stale';
    if(follow && !db.prepare('SELECT 1 FROM focus WHERE session=? AND name=? AND expires>?').get(session,name,Date.now())) return 'stale';
    if(id && !db.prepare(`SELECT 1 FROM jobs WHERE id=? AND state='running' AND started>=?`).get(id,Date.now()-90000))return 'stale';
    let saved;
    if(action==='update' && old && old.score>=0.48 && old.value!==value){
      const live=db.prepare('SELECT source FROM active WHERE name=?').get(name);
      if(!live)return 'stale';
      if(!follow && ['verified','manual'].includes(live.source))return 'skipped';
      saved=db.prepare('UPDATE preferences SET value=?,updated=? WHERE name=? AND value=? AND updated=?').run(value,now,name,old.value,old.updated);
    } else if(action==='add' && !old && !similar.some(r=>r.score>0.84 || r.value===value)){
      saved=db.prepare('INSERT OR IGNORE INTO preferences(name,value,updated) VALUES(?,?,?)').run(name,value,now);
    }
    if(!saved?.changes) return 'skipped';
    mark(db,name,'model');
    if(session)db.prepare('INSERT OR REPLACE INTO focus VALUES(?,?,?)').run(session,name,Date.now()+600000);
    db.exec('COMMIT');
  } finally { if(db.isTransaction)db.exec('ROLLBACK'); }
  const prior=similar.find(r=>r.score>=0.48 && r.name!==name);
  if(id && action==='add' && prior){
    try { await propose(db,{name,value,updated:now},prior,reserved); }
    catch { return 'saved_without_summary'; }
  }
  return 'saved';
}
