import {test,expect} from '@playwright/test';

test('insights select the correct response and request in Playground and a paged History turn',async({page})=>{
  const run={id:'insight-fixture',prompt:'Show run insights',model:'Fixture',status:'completed',durationMs:1000,
    usage:{reportedRounds:0},answer:'Done',steps:Array.from({length:103},(_,i)=>({
      type:'mcp',id:'s'+i,label:'quote',status:i>=101?'error':'success',
      request:{name:'quote',arguments:{symbol:i>=101?'same':i}},
      response:i>=101?{isError:true,content:[{text:'Rate limit exceeded '+i}]}:{}
    }))};
  await page.route('**/api/playground?compact=*',route=>route.fulfill({json:{runs:[run],revision:1}}));
  await page.route('**/api/playground/run?*',route=>{
    const id=new URL(route.request().url()).searchParams.get('step');
    return route.fulfill({json:id?run.steps.find(s=>s.id===id):run});
  });
  await page.goto('/?playground=1');
  const dialog=page.getByRole('dialog',{name:'Agent Run Insights'});
  await page.locator('#pgInsights').click();
  await dialog.getByRole('button',{name:/Critical ·/}).click();
  await expect(dialog.locator('article:visible')).toHaveCount(1);
  await dialog.locator('select').selectOption('102');
  await expect(page.locator('#pgSteps .selected')).toContainText('103. quote');
  await expect(page.locator('#pgPayload')).toContainText('Rate limit exceeded 102');
  await page.locator('#pgInsights').click();
  await dialog.locator('.run-jump').filter({hasText:'repeated tool'}).click();
  await expect(page.locator('[data-pg-tab=request]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#pgPayload')).toContainText('same');
  await page.goto('/?history=1');
  await page.locator('#historyFile').setInputFiles({name:'insights.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
    format:'mcp-lens/agent-trace/v1',run
  }))});
  await expect(page.locator('#historyContent')).toContainText(run.prompt);
  await page.locator('#historyContent .history-insights').click();
  await dialog.locator('.run-jump').filter({hasText:'Rate limit'}).click();
  await expect(page.locator('#readerTitle')).toContainText('Step 102');
  await expect(page.locator('#readerBody')).toContainText('Rate limit exceeded 101');
  await expect(page.locator('#historyContent .history-current')).toContainText('quote');
});
