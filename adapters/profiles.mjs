import {join} from 'node:path';
import {homedir} from 'node:os';

const home=homedir(), root=join(import.meta.dirname,'..');
const user=(file)=>join(home,file);
export const key='shared-memory';
export const profiles={
  codex:['Codex','toml',join(process.env.CODEX_HOME||user('.codex'),'config.toml')],
  claude:['Claude Code','stdio',null,'项目 .mcp.json 或 claude mcp add --scope user'],
  desktop:['Claude Desktop','json',null,'设置 → 开发者 → 编辑配置'],
  antigravity:['Antigravity','json',user('.gemini/config/mcp_config.json')],
  workbuddy:['WorkBuddy','stdio',user('.workbuddy/mcp.json'),'先确认当前版本读取此文件；也可用自定义连接器'],
  codebuddy:['CodeBuddy IDE','json',user('.codebuddy/mcp.json')],
  deepseek:['DeepSeek Harness','fields',null,'设置 → MCP → 新增 stdio，按字段填写'],
  cursor:['Cursor / Grok Build Agents Window','stdio',user('.cursor/mcp.json')],
  vscode:['VS Code','vscode',null,'MCP: Open User Configuration 或项目 .vscode/mcp.json'],
  copilot:['GitHub Copilot CLI','copilot',user('.copilot/mcp-config.json')],
  gemini:['Gemini CLI','json',user('.gemini/settings.json')],
  qwen:['Qwen Code','json',user('.qwen/settings.json')],
  kimi:['Kimi Code','json',user('.kimi-code/mcp.json'),'旧版 Kimi CLI 用 ~/.kimi/mcp.json'],
  kiro:['Kiro','json',user('.kiro/settings/mcp.json')],
  cline:['Cline CLI','json',process.env.CLINE_MCP_SETTINGS_PATH||user('.cline/data/settings/cline_mcp_settings.json'),'扩展版从 Configure MCP Servers 打开文件'],
  continue:['Continue','json',null,'工作区 .continue/mcpServers/shared-memory.json'],
  lmstudio:['LM Studio','json',null,'Program → Install → Edit mcp.json'],
  zed:['Zed','zed',null,'用户 settings.json 中的 context_servers'],
  opencode:['OpenCode v2','v2',null,'opencode.json(c) 的 mcp.servers'],
  'opencode-v1':['OpenCode v1','v1',null,'opencode.json(c) 的 mcp'],
  openclaw:['OpenClaw','claw',null,'当前 openclaw.json 的 mcp.servers；JSON5 请走界面'],
  hermes:['Hermes Agent','yaml',null,'当前 profile 的 config.yaml，合并 mcp_servers 子项'],
  generic:['其他本地 MCP','json',null,'先核对客户端是否接受 mcpServers'],
  fields:['自定义 stdio 表单','fields',null,'只填界面支持的字段']
};

export function launch(mode='review'){
  if(!['review','read','full'].includes(mode))throw Error('mode');
  return {command:process.execPath,args:[join(root,'server.mjs'),mode==='full'?'--compact':'--'+mode],
    env:{AGENT_MEMORY_ORGANIZE:'0',AGENT_MEMORY_TRIAL:'0',AGENT_MEMORY_DEMO:'0'}};
}

export function profile(id,mode){
  if(!Object.hasOwn(profiles,id))throw Error('profile');
  const [label,kind,file,hint]=profiles[id];
  const spec=launch(mode);
  let path=['mcpServers',key],entry=spec;
  switch(kind){
    case 'toml':path=['mcp_servers',key];break;
    case 'yaml':path=['mcp_servers',key];break;
    case 'fields':path=[];entry={serverName:key,transport:'stdio',...spec,cwd:root};break;
    case 'vscode':path=['servers',key];entry={type:'stdio',...spec};break;
    case 'stdio':entry={type:'stdio',...spec};break;
    case 'copilot':entry={type:'local',...spec,tools:['*']};break;
    case 'zed':path=['context_servers',key];break;
    case 'claw':path=['mcp','servers',key];break;
    case 'v1':case 'v2':
      path=kind==='v1'?['mcp',key]:['mcp','servers',key];
      entry={type:'local',command:[spec.command,...spec.args],environment:spec.env};break;
  }
  const block=path.reduceRight((obj,k)=>({[k]:obj}),entry);
  return {label,kind,file,hint,path,entry,block};
}
