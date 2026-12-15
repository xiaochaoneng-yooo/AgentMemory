import {resolve} from 'node:path';
console.log(JSON.stringify({mcpServers:{'agent-memory':{
  command:process.execPath,args:[resolve(import.meta.dirname,'../server.mjs'),'--compact']
}}},null,2));
