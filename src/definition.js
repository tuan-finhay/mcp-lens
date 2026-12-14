export function modelDefinition(alias,t) {
  return {type:'function',function:{name:alias,description:`MCP tool: ${t.rawName || t.name}${t.serverLabel ? ' on '+t.serverLabel+' (#'+(t.serverId+1)+')' : ''}\n${t.description || ''}`,parameters:t.inputSchema || {type:'object',properties:{}}}};
}
