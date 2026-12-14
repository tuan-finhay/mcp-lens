import {test,expect} from '@playwright/test';
test('analytics drills into live traffic and archived samples',async({page,request})=>{
  const {token}=await (await request.get('/api/config')).json();
  const post=(path,data)=>request.post('/api/'+path,{headers:{Authorization:'Bearer '+token},data});
  const base={session:'bench',server:'demo',timestamp:Date.now()-1000};
  await post('ingest',[{...base,direction:'client',message:{id:7,method:'tools/call',params:{name:'bench_lookup',arguments:{}}}},
    {...base,timestamp:base.timestamp+155,direction:'server',message:{id:7,result:{content:[{type:'text',text:'ok-demo'}]}}}]);
  await page.goto('/?performance=1');
  await page.locator('#metricQuery').fill('bench_lookup');
  await expect(page.locator('#metricRows')).toContainText('155 ms');
  await expect(page.locator('#sideCount')).not.toHaveText('0');
  await page.locator('#metricRows [data-scope=success]').click();
  await expect(page.locator('#sampleRows')).toContainText('155 ms');
  await expect(page.locator('#sampleMore')).toBeDisabled();
  await page.locator('#sampleRows button').click();
  await expect(page.locator('#detail')).toContainText('ok-demo');
  await post('clear',{});
  await page.reload();
  await page.locator('#metricQuery').fill('bench_lookup');
  await page.locator('[data-report=payload]').click();
  await expect(page.locator('#metricHeader')).toContainText('Avg tokens');
  await page.locator('#metricRows .sample-direct').nth(1).click();
  await page.locator('#readerMode').selectOption('JSON');
  await expect(page.locator('#readerBody')).toContainText('ok-demo');
  await page.keyboard.press('Escape');
  await page.locator('[data-report=behavior]').click();
  await expect(page.locator('#metricHeader')).toContainText('Repeats');
});

test('workspace overview, settings, token usage and offline session actions',async({page,request})=>{
  const {token}=await (await request.get('/api/config')).json();
  await request.post('/api/ingest',{headers:{Authorization:'Bearer '+token},data:[
    {session:'chooser',server:'chooser',direction:'client',message:{id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'sample'}}},
    {session:'chooser',server:'chooser',direction:'server',message:{id:1,jsonrpc:'2.0',result:{content:[]}}}
  ]});
  await page.goto('/?overview=1');
  await expect(page.locator('#workspaceBody')).toContainText('Highest P95');
  await page.locator('#usageOpen').click();
  await expect(page.locator('#workspaceBody')).toContainText('Input tokens');
  await page.locator('#settingsOpen').click();
  await page.locator('#workspaceBody').getByText('Retention',{exact:true}).click();
  await expect(page.locator('#historyRetention')).toBeVisible();
  await page.locator('#replayOpen').click();
  await page.locator('#workspaceBody .workspace-row').filter({hasText:'chooser'}).getByRole('button').first().click();
  await page.locator('#workspaceBody .workspace-samples button').first().click();
  await expect(page.locator('#replayDialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#validatorOpen').click();
  await page.locator('#workspaceBody .workspace-row').filter({hasText:'chooser'}).getByRole('button').first().click();
  await expect(page.locator('.protocol')).toContainText('Negotiated version missing');
});
