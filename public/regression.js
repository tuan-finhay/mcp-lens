import {differences,metrics} from './diff.js';

export async function runCase(test,target,post,approve) {
  const servers=await post('replay/targets',{name:test.tool});
  const server=servers.find(t=>t.id===target.id && t.session===target.session);
  if (!server) throw Error('Tool unavailable or target session changed.');
  if (server.approval && !await approve(test,server)) return {status:'Skipped'};
  const {result,duration}=await post('client/replay?server='+server.id,{
    name:test.tool,arguments:test.args,session:server.session,approved:server.approval
  });
  const changes=differences(test.expected,result,test.ignore);
  const unexpectedError=!!result.isError!==!!test.expected.isError;
  return {status:changes.length || unexpectedError ? 'Failed':'Passed',changes,result,duration,metrics:metrics(result)};
}
