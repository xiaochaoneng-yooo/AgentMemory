import {DatabaseSync} from 'node:sqlite';
import {initStore} from '../store.mjs';
import {relevant} from '../semantic.mjs';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {copyFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';

// Distinct topic sets; reserve the second set for validation after tuning the first.
const groups=[[
 ['酒店隔音','订酒店优先考虑隔音效果','订酒店看重什么|度假住哪儿能睡得安静些|选旅馆有何要求|宾馆挑选注意点|推荐旅店住宿条件|挑民宿要留意什么'],
 ['插画配色','插画优先使用雾蓝色，夜景除外','插画用什么颜色|画作的色彩倾向|这幅画应该用哪种色调|绘画色彩方案|插画上色参考|画面配色怎么选'],
 ['配乐选择','视频配乐不要人声','背景音乐如何选|短片音乐|视频用什么配乐|伴奏有什么要求|剪片子时的BGM|影片音乐偏好'],
 ['字幕导出','字幕单独导出为SRT','字幕怎么导出|导出字轨的要求|字幕用什么格式|字幕要单独交付吗|成片字幕如何处理|SRT文件怎么输出'],
 ['小说叙述','小说尽量用第一人称讲述','写小说用谁的视角|小说叙事习惯|小说人称怎么挑|故事用什么人称讲|小说用我还是他|叙述小说的口吻'],
 ['会议纪要','会议记录先列负责人和期限','开会记录的格式|会议纪要先写什么|整理会议记录|会后纪要的习惯|会议要点怎么记|会议总结列哪些信息'],
 ['代码注释','编程时只给复杂逻辑写中文注释','程序注释写法|代码注释的语言|编程时要注释吗|源代码如何加说明|怎么给函数写注释|代码备注要求'],
 ['分镜运镜','分镜优先采用缓慢推镜','分镜镜头运动|分镜如何运镜|镜头脚本推动方式|分镜的运动方式|镜头移动偏好|分镜用推镜还是拉镜'],
 ['人物设定','角色定妆图加身高尺','人物设定图规范|角色定妆图怎么画|画人物资产的要求|角色设定参考|定妆图上要什么|人设图附加要求'],
 ['表格排版','表格的首行加粗，数字右对齐','表格对齐方式|表格格式要求|表头的字体|表格首行怎么排|电子表格如何排版|表格数字怎么放']
],[
 ['咖啡口味','喝咖啡不加糖，偏爱浅烘焙','咖啡想喝什么口味|咖啡甜度|点咖啡怎么选|咖啡豆烘焙程度|咖啡要加糖吗|冲咖啡有什么习惯'],
 ['运动安排','每周三傍晚跑步，雨天改室内运动','每周运动时间|跑步安排在哪天|下雨时怎么锻炼|平时几点运动|运动计划是什么|跑步碰到雨怎么办'],
 ['邮件格式','工作邮件先给摘要，结尾写行动项','发邮件的格式|工作邮件结尾写什么|邮件开头怎么写|电子邮件结构|工作邮件怎么组织|写邮件的习惯'],
 ['录音环境','录音时关掉风扇避免底噪','录音需要准备什么|如何处理录音底噪|录音时风扇开吗|录音环境要求|录音前检查哪些东西|录音要注意什么'],
 ['列车座位','乘火车喜欢靠窗座位','火车座位怎么选|乘列车坐哪里|订火车票选座|火车靠窗还是过道|坐火车位置偏好|铁路出行座位要求'],
 ['照片归档','照片以拍摄年月分目录保存','照片如何分类|相片怎么存放|照片目录怎么建|保存照片的规则|照片归档的方法|照片按什么日期整理'],
 ['周报结构','周报先写本周产出，再列阻塞事项','周报先列什么|每周工作报告结构|怎么整理周报|周报内容顺序|周报结尾的安排|写周报有哪些要求'],
 ['对白节奏','剧本对白用短句，允许停顿','对白怎么写|台词句子长短|剧本对白风格|角色对话的节奏|对白要留停顿吗|剧本的台词有什么讲究'],
 ['网页布局','网页优先适配小屏幕，导航放在底部','网页导航放哪里|网页布局规则|网页适配什么屏幕|网页设计的优先级|网页排版要求|网页在手机上怎么布局'],
 ['阅读笔记','读书笔记标明原书页码和作者','阅读笔记格式|读书摘抄标注什么|看书怎么记笔记|阅读笔记要写作者吗|做读书笔记的要求|摘录书本内容要标页码吗']
]];
const negatives=[
 '计算七乘以八|今天星期几|最近会下雪吗|煮饭放多少水|花盆怎么浇水|电池为何发热|地球有多大|车轮为什么是圆的|介绍古代历史|沙漠如何形成|做一碗面条|怎么挑苹果|水温多少合适|一公里多少米|什么叫光合作用|电梯怎么运行|金属导电原理|冰箱怎么除霜|把八除以二|糖为什么是甜的|杭州在哪儿|经纬度的意义|明天会降温吗|洗衣机原理|十进制转二进制|运动鞋清洗|请介绍北极|介绍围棋规则|一百开平方|有多少个季节|介绍长江|什么是重力|车票退票时间|早餐吃什么|手机怎么充电|木材怎么防潮|白天有几小时|地铁怎么换乘|学习法语的建议|番茄如何种植',
 '为什么有潮汐|电饭锅的保温原理|找一个成语|键盘进水怎么办|八乘八等于多少|介绍太阳系|水结冰的条件|说说故宫历史|清洗窗帘步骤|圆周率是什么|蜡烛为什么发光|橙子如何保鲜|冰川在哪里|怎么计算利息|薄荷怎么种|谁发明了造纸术|地球为何自转|整理书房的办法|竹子生长条件|泡茶水温多少|介绍南极气候|毛衣缩水怎么办|讲解凸透镜|古诗押韵规则|翻译你好|什么是光年|纸张怎么造|台灯如何选购|清洁水垢方法|单位换算千克|一年几个季度|北京经度是多少|解释白露节气|百科词条的定义|小数怎么相乘|如何制作酸奶|太阳几点下山|冬天如何保暖|无线电原理|西瓜怎么挑'
];
// A final set, pooling both catalogs, scored separately from regression examples.
if(process.argv[2]==='holdout'){
  const questions=[
    '订宾馆的第一要素|出门旅游住宿要关注哪方面',
    '画插画时色调如何确定|绘画中偏爱哪种色系',
    '配乐要不要有人唱歌|视频背景音乐要带人声吗',
    '片子交付时字幕留在哪|字幕的文件类型',
    '小说叙事一般以谁为主语|写小说时用第几人称',
    '记录会议内容的重点|纪要里要不要标截止期',
    '写代码时注释多不多|哪些代码段需要注释',
    '分镜里习惯怎么推拉|设计镜头脚本的运镜',
    '人物资产图要不要标身高|角色形象设定图要带什么',
    '表格里的数值靠哪边|表格标题行怎么处理',
    '咖啡豆选哪种烘焙度|喝咖啡要糖包吗',
    '运动安排碰到下雨天怎么办|什么时间出去跑步',
    '工作邮件先交代什么|写邮件的收尾方式',
    '开始录音前要关什么|录音需要减少什么噪声',
    '买火车票挑哪一侧|列车座位靠过道行吗',
    '拍好的照片怎么建文件夹|归档照片按月还是日',
    '周报应该包括哪些板块|周报怎么写开头',
    '剧本里对白要长还是短|写台词的时候要考虑停顿吗',
    '设计网页要先看哪种尺寸|网页版导航条位置',
    '做阅读笔记都记哪些信息|读书笔记要写出处吗'
  ];
  const rows=groups.flat();const db=new DatabaseSync(':memory:');initStore(db);
  for(const [name,value] of rows)db.prepare('INSERT INTO preferences VALUES(?,?,?)').run(name,value,new Date(0).toISOString());
  const misses=[],extras=[],unrelated=[],cases=[];
  for(const [i,qs] of questions.entries())for(const q of qs.split('|')){
    const names=(await relevant(db,q)).slice(0,3).map(r=>r.name);
    cases.push([q,rows[i][0]]);
    if(!names.includes(rows[i][0]))misses.push(q);
    if(names.some(n=>n!==rows[i][0]))extras.push([q,names]);
  }
  for(const q of '帮我算一下三加九|解释什么是昼夜温差|给我一道几何题|怎样给花浇水|如何洗掉墨水|发酵需要哪些条件|闰月是什么意思|路灯什么时候亮|云是什么组成的|三角形面积求法|说说长城的来历|圆的周长怎么算|查查周末的气温|风从哪里来|解释数字货币|想学一门外语|柠檬为什么酸|如何保养手表|京剧有什么行当|塑料为什么不导电|介绍颐和园|怎么把厘米换成米|水壶的水垢怎么处理|小时和分钟的换算|土豆怎么储存|极光的成因|闹钟响了几次|温度计的原理|哪里能看到日食|菠萝怎么削皮|长方形有几条边|篮球场有多大|番茄酱做法|给我一个绕口令|维生素有哪些|冰的密度是多少|如何换灯泡|简单介绍台风|一句话说明杠杆原理|今天几号'.split('|')){
    cases.push([q,null]);const found=await relevant(db,q);if(found.length)unrelated.push([q,found[0].name]);
  }
  db.close();console.log({hits:40-misses.length,misses,extras,unrelated});
  if(misses.length>2||unrelated.length>1)process.exitCode=1;
  assert.equal(new Set(cases.map(([q])=>q)).size,80);
  const root=resolve(import.meta.dirname,'..'),base=join(root,'audit-run');mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,'mixed-'));
  for(const f of ['store','server','semantic','organize'])copyFileSync(join(root,f+'.mjs'),join(dir,f+'.mjs'));
  const loader=`import {registerHooks} from 'node:module';registerHooks({resolve(s,c,next){return s==='./engine/vector.mjs'?{url:'${new URL('../engine/vector.mjs',import.meta.url)}',shortCircuit:true}:next(s,c)}})`;
  const client=new Client({name:'mixed-test',version:'1'});
  async function call(args){
    const r=await client.callTool({name:'memory',arguments:args});assert.ok(!r.isError);return JSON.parse(r.content[0].text);
  }
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,args:['--import','data:text/javascript,'+encodeURIComponent(loader),join(dir,'server.mjs'),'--compact'],env:{AGENT_MEMORY_DEMO:'1',AGENT_MEMORY_ORGANIZE:'0',TEMP:dir,TMP:dir,NODE_DISABLE_COMPILE_CACHE:'1'}}));
    for(const [name,value] of rows)await call({action:'remember',name,value});
    let hits=0,noise=0,extra=0;
    for(const [query,target] of cases){
      const r=await call({action:'recall',query});assert.ok(!r.warning && r.preferences.length<=3);
      if(!target){if(r.preferences.length)noise++;continue}
      if(r.preferences.some(x=>x.name===target))hits++;
      if(r.preferences.some(x=>x.name!==target))extra++;
    }
    console.log('MCP',{hits,noise,extra});if(hits<38||noise>1)process.exitCode=1;
  }finally{await client.close()}
}
const rounds=process.argv[2]==='holdout'?[]:process.argv[2]?[Number(process.argv[2])-1]:[0,1];
for(const index of rounds){
  const db=new DatabaseSync(':memory:');initStore(db);
  const rows=groups[index],bad=[],extra=[],falseHits=[],seen=new Set();
  for(const [name,value] of rows)db.prepare('INSERT INTO preferences VALUES(?,?,?)').run(name,value,new Date(0).toISOString());
  async function test(q,target){
    assert(!seen.has(q));seen.add(q);
    const names=(await relevant(db,q)).slice(0,3).map(r=>r.name);
    if(target){if(!names.includes(target))bad.push(q);else if(names.length>1)extra.push(q)}
    else if(names.length)falseHits.push([q,names]);
  }
  for(const [name,,queries] of rows)for(const q of queries.split('|'))await test(q,name);
  for(const q of negatives[index].split('|'))await test(q);
  assert.equal(seen.size,100);db.close();
  console.log({round:index+2,top3:60-bad.length,negativeErrors:falseHits.length,mixed:extra.length,bad,falseHits,extra});
  if(bad.length>3||falseHits.length>1)process.exitCode=1;
}
