import { expect, test } from '@playwright/test';

test('候选站点只读门禁：公开页面、在线模式与真实目录接口', async ({ page, baseURL }) => {
  await page.goto(baseURL!);
  await expect(page.locator('.mode-pill'), '目标必须是在线模式，不能以作者预演冒充真实站点').toHaveText('在线演出');
  await expect(page.locator('.poster-card')).toHaveCount(5);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The Gateway rejects non-browser HTTP clients; read through the page's own same-origin fetch.
  const result = await page.evaluate(async () => {
    const response = await fetch('/functions/v1/app/api/episodes', { credentials: 'same-origin' });
    return { status: response.status, contentType: response.headers.get('content-type'), body: await response.json() as unknown };
  });
  expect(result.status, '真实目录接口应匿名返回200').toBe(200);
  expect(result.contentType).toContain('application/json');
  const catalog = result.body as { id: string }[];
  expect(catalog.map(episode => episode.id).sort()).toEqual(['hiss', 'office', 'reply', 'romance', 'wedding']);
  expect(await page.evaluate(() => localStorage.getItem('retake.authored.v1'))).toBeNull();
});
