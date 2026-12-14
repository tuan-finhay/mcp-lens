import { createInterface } from 'node:readline';
const send = message => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
createInterface({input:process.stdin}).on('line', async line => {
  const req = JSON.parse(line); if (req.id === undefined) return;
  if (req.method === 'initialize') return send({id:req.id,result:{protocolVersion:req.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'lens-demo',version:'1.0.0'}}});
  if (req.method === 'tools/list') return send({id:req.id,result:{tools:[{name:'search_documents',description:'Search demo documents',inputSchema:{type:'object',properties:{query:{type:'string'}}}},{name:'get_weather',description:'Get demo weather',inputSchema:{type:'object',properties:{city:{type:'string'}}}}]}});
  if (req.method === 'tools/call') { await new Promise(r => setTimeout(r,req.params.name === 'search_documents' ? 180 : 65)); const fail = req.params.arguments?.city === 'Atlantis'; return send({id:req.id,result:{isError:fail,content:[{type:'text',text:fail ? 'City not found: Atlantis' : req.params.name === 'search_documents' ? JSON.stringify({documents:[{title:'MCP integration guide',score:0.98},{title:'Tool debugging handbook',score:0.91}]}) : 'Ho Chi Minh City: 29°C, partly cloudy'}]}}); }
  send({id:req.id,error:{code:-32601,message:'Method not found'}});
});
