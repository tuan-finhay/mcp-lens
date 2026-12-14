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
