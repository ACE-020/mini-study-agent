/* 集合侧栏 / 最近对话 / 集合页 / 草稿归属 / 移动与取消回归。
   由 tests/check_delivery.py 在 Flask fixture + 模拟模型下运行（STUDY_QA_URL 指向隔离 fixture）。
   模型与数据都是模拟的，不调用真实 API。 */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const origin = process.env.STUDY_QA_URL || 'http://127.0.0.1:8766';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto(origin);
    await page.waitForFunction(() => document.querySelector('#model-status').textContent.includes('已配置'));

    const collectionNames = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('#home-collections-list .home-collection-name-link'))
        .map((el) => el.textContent.trim()));
    const recentTitles = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('#conversation-list .conversation-item .conversation-title'))
        .map((el) => el.textContent.trim()));
    const recentIds = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('#conversation-list .conversation-item'))
        .map((el) => el.dataset.conversationId));
    const collectionFolders = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('#home-collections-list .home-collection-folder')).map((folder) => ({
        name: (folder.querySelector('.home-collection-name-link') || {}).textContent || '',
        expanded: (folder.querySelector('.home-collection-toggle') || {}).getAttribute('aria-expanded'),
        childIds: Array.from(folder.querySelectorAll('.home-collection-children .conversation-item'))
          .map((el) => el.dataset.conversationId),
        empty: Boolean(folder.querySelector('.home-collection-children .conversation-empty')),
      })));
    const recentGroupHeads = () => page.evaluate(() =>
      document.querySelectorAll('#conversation-list .conversation-group-head').length);
    const activeConversationId = () => page.evaluate(() =>
      (typeof conversationStore !== 'undefined' && conversationStore) ? conversationStore.activeId : null);
    const collectionIdByName = (name) => page.evaluate((n) => {
      const select = document.querySelector('#home-collection-select');
      return Array.from(select.options).find((o) => o.textContent === n)?.value || null;
    }, name);

    async function createCollection(name) {
      page.once('dialog', (dialog) => dialog.accept(name));
      await page.locator('#home-new-collection').click();
      await page.waitForFunction((n) =>
        Array.from(document.querySelectorAll('#home-collections-list .home-collection-name-link'))
          .some((el) => el.textContent.trim() === n), name);
    }

    async function sendDraft(text) {
      await page.evaluate((value) => {
        const node = document.querySelector('#draft');
        node.value = value;
        node.dispatchEvent(new Event('input', { bubbles: true }));
      }, text);
      const response = page.waitForResponse((r) =>
        r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/chat');
      await page.locator('#organize-submit').click();
      await response;
      await page.waitForFunction(() => !state.busy);
    }

    async function openMenu(id) {
      const item = page.locator(`#conversation-list .conversation-item[data-conversation-id="${id}"]`);
      await item.locator('.conversation-menu-toggle').click();
      await item.locator('.conversation-menu-popover').waitFor({ state: 'visible' });
      return item;
    }

    async function waitFolderContains(collectionName, conversationId) {
      await page.waitForFunction(({ name, id }) => {
        const folder = Array.from(document.querySelectorAll('#home-collections-list .home-collection-folder'))
          .find((f) => (f.querySelector('.home-collection-name-link') || {}).textContent === name);
        return folder && Array.from(folder.querySelectorAll('.home-collection-children .conversation-item'))
          .some((el) => el.dataset.conversationId === id);
      }, { name: collectionName, id: conversationId });
    }
    async function waitFolderNotContains(collectionName, conversationId) {
      await page.waitForFunction(({ name, id }) => {
        const folder = Array.from(document.querySelectorAll('#home-collections-list .home-collection-folder'))
          .find((f) => (f.querySelector('.home-collection-name-link') || {}).textContent === name);
        return folder && !Array.from(folder.querySelectorAll('.home-collection-children .conversation-item'))
          .some((el) => el.dataset.conversationId === id);
      }, { name: collectionName, id: conversationId });
    }

    /* ---- 1. 集合侧栏 ---- */
    console.log('SECTION 1: collections sidebar');
    assert.equal(await page.locator('#home-collections-list').isVisible(), true, '集合列表应可见');
    assert.equal(await recentGroupHeads(), 0, '空历史下最近对话不应出现分组行');
    await createCollection('A');
    await createCollection('B');
    assert.deepEqual((await collectionNames()).sort(), ['A', 'B'], '两个集合都应出现在集合栏');
    let folders = await collectionFolders();
    assert.ok(folders.every((f) => f.expanded === 'true' && f.empty), '空集合展开后应显示暂无对话');
    const idA = await collectionIdByName('A');
    const idB = await collectionIdByName('B');
    assert.ok(idA && idB, '集合下拉应有 A/B');

    /* ---- 2. 首发 ---- */
    console.log('SECTION 2: first send');
    assert.equal((await recentTitles()).length, 0, '首发前最近对话应为空');
    await sendDraft('第一份错题 求 x^2 的导数');
    await page.waitForFunction(() => document.querySelectorAll('#conversation-list .conversation-item').length === 1);
    assert.equal((await recentTitles()).length, 1, '首发只应产生一条历史');
    assert.equal(await recentGroupHeads(), 0, '最近对话平铺，无分组行');
    const firstId = (await recentIds())[0];
    assert.ok(firstId, '历史对话应有稳定 ID');

    /* ---- 3. 「⋯」菜单双向移动 ---- */
    console.log('SECTION 3: menu move');
    let menu = await openMenu(firstId);
    await menu.locator('.conversation-menu-item', { hasText: '移入「A」' }).click();
    await waitFolderContains('A', firstId);
    assert.ok((await recentIds()).includes(firstId), '移入后最近仍平铺该对话');
    assert.equal(await recentGroupHeads(), 0, '移入后最近仍无分组行');
    menu = await openMenu(firstId);
    await menu.locator('.conversation-menu-item', { hasText: '未归入集合' }).click();
    await waitFolderNotContains('A', firstId);
    folders = await collectionFolders();
    assert.ok(folders.find((f) => f.name === 'A').empty, '移出后 A 为空但仍可展开');
    assert.ok((await recentIds()).includes(firstId), '原对话仍留在最近');

    /* ---- 4. 集合页：进入、侧栏按钮只切侧栏、点条目切回聊天 ---- */
    console.log('SECTION 4: collection page');
    await page.locator('#home-collection-select').selectOption(idA);
    await waitFolderContains('A', firstId);
    await page.locator('#home-collections-list .home-collection-name-link').first().click();
    await page.waitForFunction(() => document.querySelector('#organize-workspace').dataset.homeCollection === 'open');
    assert.equal(await page.locator('#home-collection-view').isVisible(), true, '集合页应可见');
    assert.equal(await page.locator('.home-chat-body').isVisible(), false, '集合页应隐藏聊天区');
    assert.equal(await page.locator('#collection-page-conversations .conversation-item').count(), 1, '集合页列出本集合对话');
    await page.locator('#home-left-toggle').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#home-collection-view').isVisible(), true, '切侧栏后仍在集合页');
    await page.locator('#home-left-toggle').click();
    await page.locator('#collection-page-conversations .conversation-item .conversation-open').first().click();
    await page.waitForFunction(() => !document.querySelector('#organize-workspace').dataset.homeCollection);
    assert.equal(await page.locator('.home-chat-body').isVisible(), true, '点击聊天条目后切回聊天区');

    /* ---- 5. 刷新恢复 ---- */
    console.log('SECTION 5: refresh');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#model-status').textContent.includes('已配置'));
    await page.waitForFunction(() => (typeof conversationStore !== 'undefined' && conversationStore.available));
    await page.waitForFunction(() => document.querySelectorAll('#organize-messages .message').length >= 2);
    assert.equal(await activeConversationId(), firstId, '刷新后应恢复同一对话而非草稿');
    assert.equal(await page.locator('#home-collection-select').inputValue(), idA, '刷新后归属恢复为 A');

    /* ---- 6. 带集合首次发送 ---- */
    console.log('SECTION 6: first send with collection');
    await page.locator('#home-collections-list .home-collection-name-link').nth(1).click();
    await page.waitForFunction(() => document.querySelector('#organize-workspace').dataset.homeCollection === 'open');
    await page.locator('#collection-page-new-chat').click();
    await page.waitForFunction(() => !document.querySelector('#organize-workspace').dataset.homeCollection);
    await page.waitForFunction((id) => document.querySelector('#home-collection-select').value === id, idB);
    assert.equal(await page.locator('#home-collection-select').inputValue(), idB, '集合页新对话应预选 B');
    await sendDraft('第二份错题 求 x^3 的导数');
    await page.waitForFunction(() => document.querySelectorAll('#conversation-list .conversation-item').length === 2);
    const secondId = await page.evaluate((exclude) => {
      const ids = Array.from(document.querySelectorAll('#conversation-list .conversation-item'))
        .map((el) => el.dataset.conversationId);
      return ids.find((id) => id !== exclude) || null;
    }, firstId);
    assert.ok(secondId, '应有第二条历史');
    await waitFolderContains('B', secondId);
    // 全局新对话不继承集合
    await page.locator('#new-conversation').click();
    await page.waitForFunction(() => document.querySelector('#home-collection-select').value === '');
    assert.equal(await page.locator('#home-collection-select').inputValue(), '', '全局新对话不继承集合');

    /* ---- 7. 移动失败：错误可见且归属不变 ---- */
    console.log('SECTION 7: move failure');
    await page.route('**/api/conversations/*/move', async (route) => {
      await route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: '模拟移动失败' }) });
    });
    menu = await openMenu(secondId);
    await menu.locator('.conversation-menu-item', { hasText: '移入「A」' }).click();
    await page.waitForFunction(() => {
      const n = document.querySelector('#notice');
      return !n.hidden && n.textContent.includes('模拟移动失败');
    });
    assert.equal(await page.locator('#home-collection-select').inputValue(), '', '移动失败后归属不变');
    await page.unroute('**/api/conversations/*/move');

    /* ---- 7b. 下拉失败：错误可见、下拉恢复旧归属、侧栏与服务端归属保持 ---- */
    console.log('SECTION 7b: dropdown move failure restores');
    await page.locator(`#conversation-list .conversation-item[data-conversation-id="${firstId}"] .conversation-open`).click();
    await page.waitForFunction((id) => conversationStore.activeId === id, firstId);
    assert.equal(await page.locator('#home-collection-select').inputValue(), idA, '前置：firstId 应属 A');
    await page.route('**/api/conversations/*/move', async (route) => {
      await route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: '模拟下拉移动失败' }) });
    });
    await page.locator('#home-collection-select').selectOption('');
    await page.waitForFunction(() => {
      const n = document.querySelector('#notice');
      return !n.hidden && n.textContent.includes('模拟下拉移动失败');
    });
    assert.equal(await page.locator('#home-collection-select').inputValue(), idA, '下拉失败应恢复旧归属 A');
    await waitFolderContains('A', firstId);
    const serverCollectionId = await page.evaluate(async (id) => {
      const resp = await fetch('/api/conversations/' + id);
      const data = await resp.json();
      return data.conversation.collection_id;
    }, firstId);
    assert.equal(serverCollectionId, idA, '服务端归属应保持 A');
    await page.unroute('**/api/conversations/*/move');

    /* ---- 8. 生成时停止 ---- */
    console.log('SECTION 8: stop during generation');
    await page.evaluate(() => {
      const node = document.querySelector('#draft');
      node.value = '等待停止';
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const chatReq = page.waitForRequest((r) =>
      r.method() === 'POST' && new URL(r.url()).pathname === '/api/chat');
    await page.locator('#organize-submit').click();
    await chatReq;
    await page.waitForFunction(() => state.busy && !document.querySelector('#stop-request').hidden);
    await page.locator('#stop-request').click();
    await page.waitForFunction(() => !state.busy, null, { timeout: 8000 });
    const afterStop = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#organize-messages .message-body')).map((el) => el.textContent));
    assert.ok(!afterStop.some((t) => t.includes('这条迟到的回复不应进入对话')), '延迟回复不应入历史');

    /* ---- 9. 两集合合成资料隔离（fixture API 直接建附件） ---- */
    console.log('SECTION 9: material isolation');
    async function createAttachment(conversationId, name, content) {
      await page.evaluate(async ({ id, name, content }) => {
        const file = new File([content], name, { type: 'text/plain' });
        const form = new FormData();
        form.append('files', file);
        form.append('conversation_id', id);
        form.append('page_range', '');
        form.append('keep_image_ids', '[]');
        form.append('request_id', crypto.randomUUID());
        const resp = await fetch('/api/intake/read', { method: 'POST', body: form });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'intake read failed');
      }, { id: conversationId, name, content });
    }
    await createAttachment(firstId, 'a.md', '# 资料 A\n求 x^2 导数');
    await createAttachment(secondId, 'b.md', '# 资料 B\n求 x^3 导数');
    await page.locator('#home-collections-list .home-collection-name-link').first().click();
    await page.waitForFunction(() => document.querySelector('#organize-workspace').dataset.homeCollection === 'open');
    await page.waitForFunction(() => {
      const names = Array.from(document.querySelectorAll('#collection-page-materials .home-file-name'))
        .map((el) => el.textContent);
      return names.includes('a.md');
    });
    const materialNamesA = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#collection-page-materials .home-file-name')).map((el) => el.textContent));
    assert.ok(materialNamesA.includes('a.md'), `A 集合页应含 a.md，实际：${materialNamesA}`);
    assert.ok(!materialNamesA.includes('b.md'), `A 集合页不应含 b.md，实际：${materialNamesA}`);
    await page.evaluate(() => { if (window.homeUi && window.homeUi.closeCollectionPage) window.homeUi.closeCollectionPage(); });

    /* ---- 10. 布局 ---- */
    console.log('SECTION 10: layout');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(300);
    const convBox = await page.locator('.home-conversation').boundingBox();
    const srcBox = await page.locator('#source-panel').boundingBox();
    assert.ok(convBox && srcBox, '对话区与输入区应有布局盒');
    const convCenter = convBox.x + convBox.width / 2;
    const srcCenter = srcBox.x + srcBox.width / 2;
    assert.ok(Math.abs(convCenter - srcCenter) < 8, `输入应在对话区居中：${convCenter} vs ${srcCenter}`);
    assert.ok((srcBox.y + srcBox.height) >= (900 - 160), `输入应靠视口底：bottom=${srcBox.y + srcBox.height}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `窄屏不应横溢出：${overflow}`);
    const narrowSrc = await page.locator('#source-panel').boundingBox();
    assert.ok(narrowSrc && narrowSrc.width > 0 && narrowSrc.height > 0, '窄屏输入区应可见');

    assert.deepEqual(pageErrors, [], '页面不应有未捕获异常');
    console.log('PASS: collection UI regression.');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
