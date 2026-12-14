import {test,expect} from '@playwright/test';
import http from 'node:http';

test('save, reload and compare no-tool cases with a local provider',async ({page,request})=>{
  const auth=[];
  const fixture=http.createServer((req,res)=>{
    auth.push(req.headers.authorization);
    req.resume();
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'Hello'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:2,total_tokens:12}}));
  });
  await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
  try {
    const {token}=await (await request.get('/api/config')).json();
    const config=await request.post('/api/providers/save',{headers:{Authorization:'Bearer '+token},data:{makeDefault:true,model:'fixture',baseUrl:'http://127.0.0.1:'+fixture.address().port+'/v1',apiKey:'fake-key'}});
    expect(config.ok()).toBeTruthy();
    const second=await request.post('/api/providers/save',{headers:{Authorization:'Bearer '+token},data:{
      name:'Second provider',model:'alternate',baseUrl:'http://127.0.0.1:'+fixture.address().port+'/v1',apiKey:'second-test-key'}});
    const {id}=await second.json();
    await page.goto('/?eval=1');
    await page.locator('#evalName').fill('Greetings');
    await page.getByPlaceholder('Prompt to evaluate').fill('Hello');
    await page.locator('#evalSettings summary').click();
    await page.locator('#evalCompare').check();
    await page.locator('#evalBProvider').selectOption(id);
    await page.locator('#evalSave').click();
    await expect(page.locator('#evalStatus')).toContainText('Saved');
    await page.reload();
    await page.locator('#evalSuites').selectOption('Greetings');
    await expect(page.getByPlaceholder('Prompt to evaluate')).toHaveValue('Hello');
    await expect(page.locator('#evalBProvider')).toHaveValue(id);
    await page.locator('#evalRun').click();
    await expect(page.locator('#evalEstimate')).toContainText('2 evaluations');
    await page.locator('#evalStart').click();
    await expect(page.locator('#evalReport')).toContainText('completed');
    await page.getByRole('button',{name:'Regressed · 0'}).click();
    expect(auth).toEqual(['Bearer fake-key','Bearer second-test-key']);
    await expect(page.locator('#evalReport details')).toBeHidden();
    await page.getByRole('button',{name:'Unchanged · 1'}).click();
    await expect(page.locator('#evalReport details')).toBeVisible();
    await expect(page.locator('.eval-summary article')).toHaveCount(2);
    await expect(page.locator('.eval-summary')).toContainText('100% passed');
  } finally {fixture.closeAllConnections();fixture.close();}
});
