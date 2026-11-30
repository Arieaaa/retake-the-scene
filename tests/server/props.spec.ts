import { expect, test, type Locator, type Page } from '@playwright/test';
import type { PlayerView } from '../../shared/contracts';

async function current(page: Page): Promise<PlayerView> {
  return page.evaluate(async () => {
    const [, , run, branch] = location.hash.split('/');
    const response = await fetch(`/functions/v1/app/api/runs/${run}/branches/${branch}`);
    if (!response.ok) throw new Error(`read failed: ${response.status}`);
    return response.json();
  });
}

async function submit(page: Page, button: Locator): Promise<PlayerView> {
  const pending = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/turns'));
  await button.click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(200);
  const view = await response.json() as PlayerView;
  expect(view.visibleEvents.some(event => event.source === 'live')).toBe(false);
  return view;
}

async function slider(slider: Locator, value: number) {
  await slider.focus();
  await slider.press('Home');
  const min = Number(await slider.getAttribute('min') ?? '0');
  for (let step = min; step < value; step++) await slider.press('ArrowRight');
  await expect(slider).toHaveValue(String(value));
}

test('独立婚礼控台：私看授权、公播确认、刷新、断网重试和倒带隔离', async ({ page }) => {
  await page.goto('/#/episode/wedding');
  const desk = page.locator('.wedding-desk');
  await expect(desk).toBeVisible();
  const opening = await current(page);
  await desk.locator('input[type="radio"][value="credits"]').check();
  await expect(desk.locator('[data-action="wedding_authorize"]')).toBeDisabled();
  const alone = await submit(page, desk.locator('[data-action="wedding_preview"]'));
  expect(alone.weddingDesk).toMatchObject({ preview: 'credits', authorized: false, program: 'holding' });
  expect(alone.stage).toBe(1);
  expect(alone.visibleEvents.slice(opening.visibleEvents.length).every(event => event.audience.length === 1)).toBe(true);
  await desk.locator('input[type="checkbox"]').check();
  await submit(page, desk.locator('[data-action="wedding_preview"]'));
  const consent = await submit(page, desk.locator('[data-action="wedding_authorize"]'));
  expect(consent.weddingDesk?.authorized).toBe(true);
  await desk.locator('[data-action="wedding_broadcast"]').click();
  const confirmation = desk.getByRole('group', { name: '确认公开播出' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: /取消/ }).click();
  expect((await current(page)).revision).toBe(consent.revision);
  await desk.locator('[data-action="wedding_broadcast"]').click();
  const broadcast = await submit(page, confirmation.getByRole('button', { name: /确认/ }));
  expect(broadcast.weddingDesk?.program).toBe('credits');
  expect(broadcast.ending).toBeNull();
  await page.reload();
  await expect(desk).toBeVisible();
  expect((await current(page)).weddingDesk).toEqual(broadcast.weddingDesk);
  await page.context().setOffline(true);
  await desk.locator('[data-action="wedding_stop"]').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.context().setOffline(false);
  const stopped = await submit(page, page.getByRole('button', { name: '重试原操作', exact: true }));
  expect(stopped.revision).toBe(broadcast.revision + 1);
  expect(stopped.weddingDesk?.program).toBe('holding');
  await desk.locator('[data-action="wedding_broadcast"]').click();
  await submit(page, confirmation.getByRole('button', { name: /确认/ }));
  const ended = await submit(page, desk.locator('[data-action="wedding_finish"]'));
  expect(ended.ending?.id).toBe('wedding.credits');
  await page.getByRole('button', { name: '倒带', exact: true }).click();
  const forkResponse = page.waitForResponse(response => response.url().endsWith('/forks'));
  await page.locator('.rewind-list').first().getByRole('button').nth(2).click();
  expect((await forkResponse).status()).toBe(201);
  await expect(desk.locator('[data-action="wedding_authorize"]')).toBeEnabled();
  const forked = await current(page);
  expect(forked.weddingDesk).toMatchObject({ authorized: false, program: 'holding' });
  await page.goto(`/#/play/${ended.runId}/${ended.branchId}`);
  await expect(page.locator('.scene-title h1')).toHaveText('婚礼现场返工版');
  expect((await current(page)).weddingDesk?.program).toBe('credits');
});

test('独立网恋裁片：遮名、取消零写、实际投递、刷新和原剧情继续', async ({ page }) => {
  await page.goto('/#/episode/romance');
  const editor = page.locator('.romance-play');
  await expect(editor).toBeVisible();
  const opening = await current(page);
  const message = opening.visibleEvents.find(event => event.eventId === opening.romancePlay!.messageIds[0])!;
  await editor.locator('input[type="checkbox"]').check();
  const ranges = editor.locator('input[type="range"]');
  await slider(ranges.nth(1), 2);
  await editor.locator('[data-action="romance_forward"]').click();
  await editor.getByRole('button', { name: /取消/ }).click();
  expect((await current(page)).revision).toBe(0);
  await editor.locator('[data-action="romance_forward"]').click();
  const sent = await submit(page, editor.getByRole('button', { name: /确认.*发送|确认.*转发/ }));
  const delivered = sent.visibleEvents.find(event => event.kind === 'screenshot_forwarded')!;
  expect(delivered.text).toContain(Array.from(message.text).slice(0, 2).join(''));
  expect(delivered.text).not.toContain(message.text);
  expect(delivered.text).not.toContain('汽水');
  expect(delivered.text).not.toContain('退堂鼓');
  expect(delivered.audience).toEqual(['player', 'friend']);
  expect(sent.stage).toBe(1);
  await page.reload();
  await expect(editor).toContainText(delivered.text);
  expect((await current(page)).visibleEvents).toEqual(sent.visibleEvents);
  await submit(page, page.locator('[data-action="open_chats"]'));
  await submit(page, page.locator('[data-action="find_draft"]'));
  const ended = await submit(page, page.locator('[data-action="send_original"]'));
  expect(ended.ending?.id).toBe('romance.bbq');
  await expect(editor.locator('[data-action="romance_forward"]')).toHaveCount(0);
});

test('独立猫空间：键盘连续调节、刷新绑定、持续哈不触发及下一声谢幕', async ({ page }) => {
  await page.goto('/#/episode/hiss');
  const stage = page.locator('.hiss-play');
  await expect(stage).toBeVisible();
  const ranges = stage.locator('input[type="range"]');
  await slider(ranges.nth(0), 20);
  expect((await current(page)).revision).toBe(0);
  let view = await submit(page, stage.locator('[data-action="hiss_pose"]'));
  expect(view.hissPlay).toMatchObject({ distance: 20, mood: 'hissing' });
  const firstHiss = view.hissPlay!.sampleEventId;
  await stage.locator('select').selectOption('duet');
  view = await submit(page, stage.locator('[data-action="hiss_bind"]'));
  expect(view.hissPlay?.armed).toBe(true);
  expect(view.ending).toBeNull();
  await page.reload();
  await expect(stage).toBeVisible();
  expect((await current(page)).hissPlay).toEqual(view.hissPlay);
  await slider(ranges.nth(0), 21);
  view = await submit(page, stage.locator('[data-action="hiss_pose"]'));
  expect(view.hissPlay!.sampleEventId).toBe(firstHiss);
  expect(view.ending).toBeNull();
  await slider(ranges.nth(0), 80);
  view = await submit(page, stage.locator('[data-action="hiss_pose"]'));
  expect(view.hissPlay?.mood).toBe('calm');
  await slider(ranges.nth(1), 90);
  view = await submit(page, stage.locator('[data-action="hiss_pose"]'));
  expect(view.hissPlay!.sampleEventId).not.toBe(firstHiss);
  expect(view.ending?.id).toBe('hiss.duet');
  await expect(stage.locator('[data-action="hiss_pose"]')).toHaveCount(0);
  await expect(page.locator('.scene-title .last-line')).toBeFocused();
});

for (const [episode, selector] of [['wedding', '.wedding-desk'], ['romance', '.romance-play'], ['hiss', '.hiss-play']]) {
  test(`独立舞台 ${episode}：四尺寸无横滚、静音、草稿不入存档`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`/#/episode/${episode}`);
    await expect(page.locator(selector)).toBeVisible();
    for (const [width, height] of [[360, 780], [640, 360], [900, 1200], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(selector).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect(page.getByRole('button', { name: '开启声音', exact: true })).toBeVisible();
      expect((await current(page)).revision).toBe(0);
      if (width === 360 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`${episode}-${width}.png`) });
    }
    expect(errors).toEqual([]);
  });
}
