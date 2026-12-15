import { test, expect } from '@playwright/test';

test('Agent streams Markdown while prompts stay literal and remote media stays blocked', async ({page}) => {
  const run = {id:'markdown-test', model:'Test', prompt:'**raw**', steps:[], usage:{}};
  const answer = [
    '## Summary', '', '**Bold** and *italic* with `inline`', '',
    '- First', '- Second', '', '> Quote', '',
    '| Tool | Time |', '| --- | ---: |', '| lookup | 20 ms |', '',
    '```json', JSON.stringify({text:'x'.repeat(300)}), '```', '',
    '[Docs](https://example.org) ![chart](https://example.org/image.png)',
    '<b>literal</b> <img src=x onerror=alert(1)> [blocked](javascript:alert(1))'
  ].join('\n');
  let running = true;
  await page.route('**/api/playground?compact=*', route => route.fulfill({json:{
    revision:running ? 1 : 2, activeId:running ? run.id : undefined,
    runs:[{...run,status:running?'running':'completed',answer:running?'**Partial**':answer}]
  }}));
  await page.goto('/?playground=1');
  const reply = page.locator('#pgMessages .pg-markdown');
  await expect(reply.locator('strong')).toHaveText('Partial');
  running = false;
  await expect(reply.locator('h2')).toHaveText('Summary');
  await expect(page.locator('.pg-bubble.user div')).toHaveText('**raw**');
  await expect(page.locator('.pg-bubble.assistant > small strong')).toHaveText('Agent');
  const user = page.locator('.pg-bubble.user');
  const agent = page.locator('.pg-bubble.assistant');
  const promptBox = await user.boundingBox();
  const replyBox = await agent.boundingBox();
  expect(promptBox.x).toBeGreaterThan(replyBox.x);
  expect(promptBox.x + promptBox.width).toBeCloseTo(replyBox.x + replyBox.width, 0);
  await expect(reply.locator('strong')).toHaveText('Bold');
  await expect(reply.locator('em')).toHaveText('italic');
  await expect(reply.locator('li')).toHaveCount(2);
  await expect(reply.locator('blockquote')).toHaveText('Quote');
  await expect(reply.locator('td').last()).toHaveCSS('text-align','right');
  await expect(reply.locator('pre code.language-json')).toHaveCount(1);
  await expect(reply.locator('a')).toHaveAttribute('rel','noopener noreferrer');
  await expect(reply.locator('img,b,script')).toHaveCount(0);
  await expect(reply).toContainText('<b>literal</b>');
  await page.setViewportSize({width:390,height:840});
  expect(await reply.locator('pre').evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
  expect(await reply.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});
