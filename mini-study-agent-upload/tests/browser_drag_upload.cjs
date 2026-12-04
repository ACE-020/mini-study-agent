// 拖拽上传：从资源管理器把文件拖到首页输入区，应进入待处理队列。
// 运行前先启动 python tests/serve_browser_fixture.py --port 8766，
// 再用 STUDY_QA_URL 指向它；模型是替身，不联网。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const origin = process.env.STUDY_QA_URL || 'http://127.0.0.1:8766';

// 在页面里构造真实 File 并派发 dragenter/dragover/drop，模拟资源管理器拖放。
async function dropFiles(page, selector, files) {
  return page.evaluate(({ selector, files }) => {
    const target = document.querySelector(selector);
    if (!target) throw new Error('找不到投放目标 ' + selector);
    const transfer = new DataTransfer();
    for (const item of files) {
      transfer.items.add(new File([item.content], item.name, { type: item.type }));
    }
    const fire = (type) => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const enterPrevented = fire('dragenter');
    const overPrevented = fire('dragover');
    const highlighted = target.classList.contains('is-drop-target')
      || Boolean(document.querySelector('.home-composer-panel.is-drop-target'));
    const dropPrevented = fire('drop');
    return { enterPrevented, overPrevented, dropPrevented, highlighted };
  }, { selector, files });
}

async function queuedNames(page) {
  return page.evaluate(() => [...document.querySelectorAll('#input-files .queued-file > span:first-child')]
    .map((node) => node.textContent.trim()));
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => document.querySelector('#model-status').textContent.includes('已配置'));
    // 首页初始化会拉对话列表并回填草稿/附件队列；等它结束再拖，避免队列被初始化覆盖。
    await page.waitForFunction(() => typeof conversationStore !== 'undefined' && !conversationStore.restoring);
    await page.waitForTimeout(300);

    // 1. 拖入一张图片：必须被拦住默认行为（否则浏览器直接打开图片），并进入待处理队列。
    const image = await dropFiles(page, '#source-panel', [
      { name: '错题.png', type: 'image/png', content: 'fake-png-bytes' },
    ]);
    assert.equal(image.overPrevented, true, 'dragover 必须 preventDefault，否则浏览器会打开文件');
    assert.equal(image.highlighted, true, '拖动期间输入区应显示可投放状态');
    assert.equal(image.dropPrevented, true, 'drop 必须 preventDefault');
    assert.deepEqual(await queuedNames(page), ['错题.png'], '拖入的图片应进入待处理文件队列');

    // 松手后高亮必须清掉。
    assert.equal(await page.locator('.home-composer-panel.is-drop-target').count(), 0, '投放后应清除高亮');

    // 2. 一次拖入多个文件（图片 + PDF + Markdown）：全部进入队列，顺序与拖入顺序一致。
    await dropFiles(page, '#source-panel', [
      { name: '练习册.pdf', type: 'application/pdf', content: 'fake-pdf' },
      { name: '笔记.md', type: 'text/markdown', content: '# 笔记' },
    ]);
    assert.deepEqual(await queuedNames(page), ['错题.png', '练习册.pdf', '笔记.md'],
      '同批拖入的多个文件应依次入队，且与已有文件累加');

    // 3. 不支持的格式：给出提示且不入队。
    const before = await queuedNames(page);
    await dropFiles(page, '#source-panel', [
      { name: '木马.exe', type: 'application/octet-stream', content: 'x' },
    ]);
    assert.deepEqual(await queuedNames(page), before, '不支持的格式不应入队');
    const notice = await page.locator('#notice').textContent();
    assert.ok(notice.includes('支持'), '应提示支持的格式，实际：' + notice);

    // 4. 拖动不含文件的选区（例如选中的文字）时不应拦截，也不应高亮。
    const textDrag = await page.evaluate(() => {
      const target = document.querySelector('#source-panel');
      const transfer = new DataTransfer();
      transfer.setData('text/plain', '一段选中的文字');
      const event = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer });
      target.dispatchEvent(event);
      return { prevented: event.defaultPrevented, highlighted: target.classList.contains('is-drop-target') };
    });
    assert.equal(textDrag.prevented, false, '纯文字拖动不应被拦截');
    assert.equal(textDrag.highlighted, false, '纯文字拖动不应显示投放高亮');

    assert.deepEqual(pageErrors, [], '页面不应出现脚本错误');
    console.log('PASS: drag and drop uploads.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
