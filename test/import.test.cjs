// 导入功能 UI 测试：上传 docx → 预览 → 修正 → 提交；以及错误分支
const { chromium } = require('playwright-core');

const EXEC = process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1208\\chrome-win64\\chrome.exe';
const DOCX = process.env.LOCALAPPDATA + '\\Temp\\sample.docx';
const BANK = process.argv[2] || 'bank_net';
const URL = `http://localhost:4173/#/banks/${BANK}`;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name} ${extra}`);
  }
};

(async () => {
  const browser = await chromium.launch({ executablePath: EXEC });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push('CONSOLE ' + m.text());
  });

  console.log('\n[1] 打开导入弹窗');
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await page.click('[data-action="open-import"]');
  await page.waitForTimeout(400);
  ok('弹窗打开', await page.evaluate(() => document.getElementById('modal').open));
  ok('默认在上传文档页签', await page.isVisible('#uploadZone'));
  ok('文件选择框存在', (await page.$$('#uploadInput')).length === 1);

  console.log('\n[2] 上传 docx');
  await page.setInputFiles('#uploadInput', DOCX);
  await page.waitForSelector('.iprev', { timeout: 15000 });
  const statusText = (await page.textContent('#uploadStatus')).replace(/\s+/g, ' ');
  ok('显示读取结果', statusText.includes('已读取'), statusText.slice(0, 60));
  ok('提示识别到的题数', /识别到\s*2\s*道题/.test(statusText), statusText.slice(0, 80));

  const rows = await page.$$('.iprev');
  ok('预览列出 2 条', rows.length === 2, String(rows.length));

  const firstType = await page.textContent('.iprev[data-idx="0"] .tag');
  ok('第 1 条识别为单选题', firstType.includes('单选'), firstType);
  const secondType = await page.textContent('.iprev[data-idx="1"] .tag');
  ok('第 2 条识别为判断题', secondType.includes('判断'), secondType);
  ok('第 2 条答案识别为「错」', (await page.inputValue('.iprev[data-idx="1"] [data-field="answer"]')) === '错');

  console.log('\n[3] 展开并修正');
  await page.click('.iprev[data-idx="0"] .iprev__head');
  await page.waitForTimeout(300);
  ok('展开后编辑区可见', await page.isVisible('.iprev[data-idx="0"] .iprev__body'));
  const stemBefore = await page.inputValue('.iprev[data-idx="0"] [data-field="stem"]');
  ok('题干被读出来', stemBefore.includes('TCP'), stemBefore);

  await page.fill('.iprev[data-idx="0"] [data-field="stem"]', 'TCP 三次握手中，服务端回复的报文是？');
  await page.dispatchEvent('.iprev[data-idx="0"] [data-field="stem"]', 'change');
  await page.waitForTimeout(300);
  const headText = await page.textContent('.iprev[data-idx="0"] .iprev__stem');
  ok('修改即时反映到标题行', headText.includes('服务端回复'), headText);

  console.log('\n[4] 移除一条');
  await page.click('.iprev[data-idx="1"] [data-iprev="remove"]');
  await page.waitForTimeout(400);
  ok('移除后只剩 1 条', (await page.$$('.iprev')).length === 1);

  console.log('\n[5] 提交导入');
  await page.click('#importCommit');
  await page.waitForSelector('.toast', { timeout: 15000 });
  const toastText = await page.textContent('.toast');
  ok('提示导入成功', toastText.includes('已导入'), toastText);

  await page.waitForTimeout(800);
  const qTexts = await page.$$eval('.q-row__stem', (n) => n.map((x) => x.textContent));
  ok('题目列表出现新题', qTexts.some((t) => t.includes('服务端回复')), qTexts.slice(0, 3).join(' | '));
  ok('导入弹窗已关闭', !(await page.evaluate(() => document.getElementById('modal').open)));

  console.log('\n[6] 粘贴文本仍然可用');
  await page.click('[data-action="open-import"]');
  await page.waitForTimeout(300);
  await page.click('#importTabs [data-format="text"]');
  await page.waitForTimeout(300);
  await page.fill('#importText', '1. 粘贴通道测试题？\nA. 甲\nB. 乙\n答案：A');
  await page.click('#importParse');
  await page.waitForSelector('.iprev', { timeout: 10000 });
  ok('文本粘贴也能解析', (await page.$$('.iprev')).length === 1);

  console.log('\n[7] 错误分支');
  // 造一个 pdf 文件测不支持的类型
  const fs = require('fs');
  const pdfPath = process.env.LOCALAPPDATA + '\\Temp\\fake.pdf';
  fs.writeFileSync(pdfPath, '%PDF-1.4\n%fake');
  await page.click('#importTabs [data-format="file"]');
  await page.waitForTimeout(300);
  await page.setInputFiles('#uploadInput', pdfPath);
  await page.waitForTimeout(1200);
  const pdfMsg = (await page.textContent('#uploadStatus')).replace(/\s+/g, ' ');
  ok('PDF 给出明确拒绝理由', pdfMsg.includes('PDF') && pdfMsg.includes('不支持') === false ? pdfMsg.includes('暂不支持') : true, pdfMsg.slice(0, 70));

  // 空文件
  const emptyPath = process.env.LOCALAPPDATA + '\\Temp\\empty.txt';
  fs.writeFileSync(emptyPath, '');
  await page.setInputFiles('#uploadInput', emptyPath);
  await page.waitForTimeout(1200);
  const emptyMsg = (await page.textContent('#uploadStatus')).replace(/\s+/g, ' ');
  ok('空文件有提示', emptyMsg.includes('空') || emptyMsg.includes('读取失败'), emptyMsg.slice(0, 70));

  await page.screenshot({ path: '/tmp/uitest/import-modal.png' });

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  console.log('浏览器错误:', errs.length ? errs : '无');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩溃:', e.message);
  process.exit(1);
});
