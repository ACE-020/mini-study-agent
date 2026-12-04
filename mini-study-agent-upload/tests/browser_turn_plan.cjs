// 本轮计划：每轮开始时先把一句计划作为独立消息显示，并提供停止入口。
// 运行前先启动 python tests/serve_browser_fixture.py --port 8766，
// 再用 STUDY_QA_URL 指向它；模型是替身，不联网。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const origin = process.env.STUDY_QA_URL || 'http://127.0.0.1:8766';

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => document.querySelector('#model-status').textContent.includes('已配置'));

    // 提交一条会让替身模型等待 3 秒的消息，计划必须在等待期间就出现。
    await page.evaluate(() => {
      const node = document.querySelector('#draft');
      node.value = '等待停止';
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const chatRequest = page.waitForRequest((request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/chat');
    await page.locator('#organize-submit').click();
    await chatRequest;

    // 独立的实时消息：消息区出现「本轮计划」卡片。
    await page.waitForFunction(() =>
      Boolean(document.querySelector('#organize-messages article.message.plan .message-plan-body')));
    const planText = await page.locator('#organize-messages article.message.plan .message-plan-body').textContent();
    assert.ok(planText.trim().length > 6, '计划应是一句完整的话：' + planText);
    assert.ok(planText.includes('下一步') || planText.includes('先'), '计划应说明先做什么：' + planText);

    // 计划与停止入口同时可见，说明「先展示计划，再执行」且能立刻停。
    assert.equal(await page.locator('#stop-request').isVisible(), true, '计划出现时应能停止');
    const barLine = await page.locator('#organize-operation .turn-plan-line').textContent();
    assert.ok(barLine.includes(planText.trim()), '操作栏应显示同一句计划：' + barLine);

    // 本轮结束后计划卡不应留在历史里。
    await page.waitForFunction(() => !state.busy, null, { timeout: 15000 });
    assert.equal(await page.locator('#organize-messages article.message.plan').count(), 0,
      '结束后的计划卡应被移除，不入历史');

    assert.deepEqual(pageErrors, [], '页面不应出现脚本错误');
    console.log('PASS: turn plan regression.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
