import { test, expect } from '@playwright/test';

test('Lens stays light and loads fonts and icons locally under a dark OS preference',async({page,baseURL})=>{
  const external=[];
  page.on('request',request=>{
    if(new URL(request.url()).origin!==new URL(baseURL).origin) external.push(request.url());
  });
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await expect(page.locator('html')).toHaveCSS('color-scheme',/light/);
  await expect(page.locator('.lens-sidebar [aria-current=page]')).toHaveId('allTraffic');
  await expect(page.locator('#themeToggle')).toHaveCount(0);
  const fonts=await page.evaluate(async()=>{
    const inter=await document.fonts.load('600 14px Inter','Tiếng Việt');
    const icons=await document.fonts.load('16px remixicon');
    return [inter.length,icons.length];
  });
  expect(fonts[0]).toBeGreaterThan(0);
  expect(fonts[1]).toBeGreaterThan(0);
  const background=await page.locator('body').evaluate(body=>getComputedStyle(body).backgroundColor);
  await page.emulateMedia({colorScheme:'light'});
  await expect(page.locator('body')).toHaveCSS('background-color',background);
  expect(external).toEqual([]);
});

test('Playground fields align on desktop and the composer fills the conversation pane',async({page})=>{
  await page.setViewportSize({width:2420,height:1320});
  await page.goto('/?playground=1');
  const provider=page.locator('#pgChoiceProvider');
  const model=page.locator('#pgChoice .lens-input__shell');
  await expect(provider).toBeVisible();
  await expect(page.locator('#pgRunSelect')).toBeHidden();
  await expect(page.locator('#pgSend')).toHaveCSS('height','36px');
  for(const width of [2420,1440,390]){
    await page.setViewportSize({width,height:900});
    const prompt=page.getByRole('textbox',{name:'Message',exact:true});
    await expect(page.locator('#pgComposer')).toHaveText('');
    for(const value of ['', 'Long message\n'.repeat(30)]){
      await prompt.fill(value);
      const shell=await page.locator('#pgComposer .lens-input__shell').boundingBox();
      const button=await page.locator('#pgSend').boundingBox();
      const text=await prompt.boundingBox();
      expect(text.y+text.height).toBeLessThanOrEqual(button.y);
      expect(shell.x+shell.width-button.x-button.width).toBeCloseTo(11,0);
      expect(shell.y+shell.height-button.y-button.height).toBeCloseTo(9,0);
      expect(button.width).toBe(button.height);
    }
    const a=await provider.boundingBox(),b=await model.boundingBox();
    expect(a.height).toBe(b.height);
    if(width>390) expect(a.y).toBe(b.y);
    else expect(a.width).toBe(b.width);
  }
});

test('Connection guide copies the demo command for the current port',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async text=>{window.copiedCommand=text;}
    }});
  });
  await page.goto('/');
  await page.locator('#setupButton').click();
  await page.locator('[data-setup=demo]').click();
  await page.getByRole('button',{name:'Copy demo commands'}).click();
  expect(await page.evaluate(()=>window.copiedCommand)).toContain('npm run demo -- --port 4319');
  await expect(page.locator('#notice')).toHaveText('Copied to clipboard');
});

test('Permissions keeps checkbox outlines inside the scroll area and policies apart', async ({page})=>{
  const tools=Array.from({length:100},(_,i)=>({
    name:'sample_tool_with_a_long_name_'+i, serverId:0, mode:'default', exposed:false
  }));
  await page.route('**/api/client/permissions?server=*',r=>r.fulfill({json:{enabled:true,session:'fixture',label:'Fixture',tools}}));
  await page.route('**/api/client/status?server=*',r=>r.fulfill({json:{state:'connected',tools}}));
  await page.goto('/?client=1');
  await page.getByRole('button',{name:'Manage server'}).click();
  await page.getByRole('tab',{name:'Permissions'}).click();
  const rows=page.locator('#permRows');
  const first=page.locator('#permItems input').first();
  const all=rows.getByRole('checkbox',{name:'Select all matching tools'});
  await expect(first).toBeVisible();
  for(const width of [1381,740,390]){
    await page.setViewportSize({width,height:900});
    const box=await first.boundingBox();
    expect((await all.boundingBox()).x).toBe(box.x);
    const scroller=await rows.boundingBox();
    expect(box.x).toBe((await page.locator('#permEnabled').boundingBox()).x);
    expect(box.x-scroller.x).toBeGreaterThanOrEqual(4);
    expect(box.width).toBe(box.height);
    expect(await rows.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const policy=await rows.locator('select').first().boundingBox();
    const badge=await rows.locator('button').first().boundingBox();
    expect(policy.y+policy.height<=badge.y || policy.x+policy.width<=badge.x).toBe(true);
    await first.press('Space');
    await expect(first).toBeChecked();
    await expect(all).toHaveJSProperty('indeterminate',true);
    await first.press('Space');
    await expect(first).not.toBeChecked();
  }
  await all.check();
  await expect(rows.locator('.perm-row input:checked')).toHaveCount(100);
  await page.locator('#permSearch').fill('name_9');
  await expect(all).toBeChecked();
  await all.uncheck();
  await expect(rows.locator('.perm-row input:checked')).toHaveCount(0);
  await page.locator('#permSearch').fill('missing');
  await expect(all).toBeDisabled();
  await page.locator('#permSearch').clear();
  await expect(all).toHaveJSProperty('indeterminate',true);
  await expect(rows.locator('.perm-row input:checked')).toHaveCount(89);
  await page.locator('#permBulk').selectOption('exclude');
  await expect(all).not.toBeChecked();
  await expect(all).toHaveJSProperty('indeterminate',false);
});
