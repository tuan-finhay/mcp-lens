import {createInterface} from 'node:readline';
const name=process.argv[2];
for await (const line of createInterface({input:process.stdin})){
  const r=JSON.parse(line);
  if(r.id==null)continue;
  let result;
  if(r.method==='initialize')result={protocolVersion:r.params.protocolVersion,serverInfo:{name,version:'1'},capabilities:{tools:{}}};
  if(r.method==='tools/list')result={tools:[{name,description:'Stock quote',annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:{type:'object',properties:{symbol:{type:'string'}}}}]};
  if(r.method==='tools/call'){
    const data={source:name,value:name==='get_stock_quote'?42:43,unit:'VND',asOf:'2026-01-02'};
    result={content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data,isError:r.params.name!==name};
  }
  console.log(JSON.stringify({jsonrpc:'2.0',id:r.id,result}));
}
