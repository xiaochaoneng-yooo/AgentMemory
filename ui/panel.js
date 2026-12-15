const $=s=>document.querySelector(s);
const labels={verified:'本人确认',manual:'手动写入',rule:'快速规则',model:'本地提炼',legacy:'历史记录',summary:'多轮归纳',agent:'Agent 提议'};
const states={pending:'排队中',running:'处理中',saved:'已保存',saved_without_summary:'已保存，归纳失败',skipped:'未采纳',stale:'版本已变',failed:'失败',expired:'超时'};
const tabs=[...document.querySelectorAll('nav button')];
const dialog=$('dialog'),list=$('#list'),query=$('#query'),filter=$('#filter');
let data,tab=0,editing;
for(const [k,v] of Object.entries(labels))filter.add(new Option(v,k));
const date=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const expired=r=>r.until!=null && r.until<=Date.now();
function add(parent,tag,text='',cls=''){
  const el=document.createElement(tag);el.className=cls;el.textContent=text;parent.append(el);return el;
}
function button(box,text,icon,action,cls=''){
  const el=add(box,'button','',cls);el.title=text;el.setAttribute('aria-label',text);
  el.append(lucide.createElement(lucide.icons[icon]));if(cls==='review')el.append(text);
  el.onclick=action;
}
function render(){
  if(!data)return;
  const groups=[data.memories.filter(r=>!expired(r)),data.pending.filter(r=>!expired(r)),data.memories.filter(expired),data.jobs];
  tabs.forEach((btn,i)=>{btn.setAttribute('aria-pressed',i===tab);if(i<3)btn.querySelector('b').textContent=groups[i].length;});
  $('#tools').hidden=tab===3;filter.hidden=tab===1;list.replaceChildren();
  if(tab===3){
    for(const job of data.jobs){
      const row=add(list,'section','','job');add(row,'strong','任务 '+job.id);add(row,'span',states[job.state]||job.state);add(row,'time',date(job.started));
    }
  }else{
    const q=query.value.trim().toLowerCase();
    const rows=groups[tab].filter(r=>(!filter.value||tab===1||filter.value===r.source)&&(r.name+' '+r.value).toLowerCase().includes(q));
    if(rows.length){
      const top=add(list,'div','','grid heading');
      for(const title of ['名称与内容','来源 / 可信分','重要性','有效期','操作'])add(top,'span',title);
    }
    for(const r of rows){
      const row=add(list,'article','','grid'),body=add(row,'div','','body');
      add(body,'strong',r.name).title='更新于 '+date(r.updated);add(body,'p',r.value);
      const source=add(row,'div','','source '+r.source);add(source,'span',labels[r.source]);add(source,'small',String(r.confidence)).title='来源评分，非准确率';
      const level=add(row,'div','','level');level.title='重要性 '+r.importance+'/5';level.setAttribute('aria-label',level.title);
      for(let i=0;i<5;i++)add(level,'i','',i<r.importance?'on':'');
      const time=add(row,'time',r.until==null?'长期':date(r.until).split(' ')[0],expired(r)?'expired':'');
      if(r.until!=null)time.title=date(r.until);
      const actions=add(row,'div','','actions');
      button(actions,r.id?'审核':'编辑',r.id?'ListChecks':'Pencil',()=>edit(r,false),r.id?'review':'');
      button(actions,r.id?'拒绝':'删除',r.id?'X':'Trash2',()=>edit(r,true),'remove');
    }
  }
  if(!list.childElementCount){
    const empty=add(list,'div','','empty');empty.append(lucide.createElement(lucide.icons.Inbox));
    add(empty,'p',groups[tab].length?'没有匹配的记忆':['暂无生效记忆','没有待确认的建议','没有已过期的记忆','暂无后台任务'][tab]);
  }
}
async function api(body){
  const res=await fetch('/api',{method:body?'POST':'GET',headers:{'X-Memory-Panel':'1','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  if(!res.ok)throw Error(res.status===409?'记录已变动，请关闭并刷新。':res.status===422?'内容可能含隐私、项目或敏感信息。':'请求失败，请检查输入或本机服务。');
  return res.json();
}
async function refresh(msg=''){
  try{data=await api();$('#mode').textContent=data.mode;render();$('#message').textContent=msg;}
  catch{$('#message').textContent='本机服务未连接，请重新启动并刷新。';}
}
function edit(r,remove){
  editing={action:remove?'remove':'save',id:r.id,name:r.name,updated:r.updated};
  $('h2').textContent=remove?(r.id?'拒绝建议':'删除记忆'):(r.id?'审核建议':'编辑记忆');
  $('h3').textContent=r.name;$('#error').textContent='';
  $('aside').textContent=remove?r.value:r.source==='agent'?(r.previous?'当前内容：'+r.previous:'Agent 提议新增'):
    r.id?`归纳依据\n① ${r.first}\n② ${r.second}`:`${labels[r.source]} · 更新于 ${date(r.updated)}`;
  $('#fields').hidden=remove;$('#value').disabled=remove;$('#value').value=r.value;
  $('#importance').value=r.importance;$('#importance').oninput();
  $('#until').value=r.until==null?'':new Date(r.until-new Date(r.until).getTimezoneOffset()*60000).toISOString().slice(0,19);
  $('#submit').className=remove?'danger':'primary';
  $('#submit').textContent=remove?(r.id?'确认拒绝':'确认删除'):(r.id?'确认共享':'保存修改');
  dialog.showModal();
}
$('form').onsubmit=async e=>{
  e.preventDefault();const payload={...editing};
  if(payload.action==='save')Object.assign(payload,{value:$('#value').value,importance:+$('#importance').value,until:$('#until').value?new Date($('#until').value).getTime():null});
  $('#submit').disabled=true;
  try{await api(payload);dialog.close();await refresh(payload.action==='save'?'已保存':payload.id?'已拒绝':'已删除');}
  catch(err){$('#error').textContent=err.message;}
  finally{$('#submit').disabled=false;}
};
$('#importance').oninput=()=>{$('output').textContent=$('#importance').value+' / 5';};
$('#cancel').onclick=$('#back').onclick=()=>dialog.close();$('#clear').onclick=()=>{$('#until').value='';};
tabs.forEach((button,i)=>button.onclick=()=>{tab=i;filter.value=query.value='';$('#message').textContent='';render();});
query.oninput=filter.onchange=render;$('#refresh').onclick=()=>refresh();
lucide.createIcons();refresh();
setInterval(()=>{if(!document.hidden&&!dialog.open)refresh();},15000);
