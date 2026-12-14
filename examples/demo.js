import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const portIndex = process.argv.indexOf('--port');
const port = portIndex < 0 ? 4318 : Number(process.argv[portIndex + 1]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Expected --port 1..65535');
const child = spawn(process.execPath,[fileURLToPath(new URL('../src/cli.js',import.meta.url)),'--hub',`http://127.0.0.1:${port}`,'--name','demo-server','--',process.execPath,fileURLToPath(new URL('./server.js',import.meta.url))],{stdio:['pipe','pipe','inherit']});
const send = m => child.stdin.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n');
child.stdout.on('data', chunk => process.stdout.write(chunk));
send({id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'lens-demo-client',version:'1.0.0'}}});
await new Promise(r=>setTimeout(r,250)); send({method:'notifications/initialized'}); send({id:2,method:'tools/list',params:{}});
for(let i=0;i<8;i++) { await new Promise(r=>setTimeout(r,i % 2 ? 20 : 350)); send({id:10+i,method:'tools/call',params:{name:i%2 ? 'get_weather':'search_documents',arguments:i%2 ? {city:i===7?'Atlantis':'Ho Chi Minh City'}:{query:'MCP debugging'}}}); }
await new Promise(r=>setTimeout(r,500)); child.stdin.end();
