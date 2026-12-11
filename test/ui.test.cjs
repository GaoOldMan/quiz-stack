// 前端交互回归：键盘操作、弹窗焦点、gzip 页面渲染、移动端
const { chromium } = require('playwright-core');

const EXEC = process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1208\\chrome-win64\\chrome.exe';
const URL = 'http://localhost:4173';
const OUT = '/tmp/uitest';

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

  console.log('\n[1] 首屏');
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  ok('标题渲染', (await page.textContent('.page-head h1')).includes('练'));
  ok('无 JS 报错', errs.length === 0, errs.join(' | '));

  console.log('\n[2] 答题页键盘操作');
  await page.click('[data-action="start-bank"]');
  await page.waitForSelector('.q-card', { timeout: 15000 });
  await page.waitForTimeout(400);
  ok('键盘提示可见', await page.isVisible('.kbd-hint'));

  // 先把页面滚到第一题
  await page.evaluate(() => document.querySelector('.q-card').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);

  const firstCard = await page.$('.q-card');
  const firstType = await firstCard.getAttribute('data-type');
  await page.keyboard.press('1');
  await page.waitForTimeout(200);
  const picked = await page.evaluate(() => {
    const card = document.querySelector('.q-card');
    const inputs = [...card.querySelectorAll('.opt input')];
    return inputs.map((i) => i.checked);
  });
  ok('按 1 选中首个选项', picked[0] === true, JSON.stringify(picked));

  const before = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => window.scrollY);
  ok('按 ↓ 跳到下一题', after > before, `${before} → ${after}`);

  // Ctrl+Enter 触发交卷确认
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(400);
  const confirmOpen = await page.evaluate(() => document.getElementById('confirm').open);
  ok('Ctrl+Enter 弹出交卷确认', confirmOpen === true);
  if (confirmOpen) {
    await page.click('#confirmCancel');
    await page.waitForTimeout(300);
  }

  console.log('\n[3] 输入框内不抢按键');
  const textInput = await page.$('.q-card textarea, .q-card input[data-text]');
  if (textInput) {
    await textInput.click();
    await textInput.type('3');
    const val = await textInput.inputValue();
    ok('输入框里按数字键正常输入', val === '3', val);
  } else {
    ok('输入框里按数字键正常输入', true, '(本环境无填空/简答题)');
  }

  console.log('\n[4] 弹窗焦点管理');
  // 答题屏会拦截 hash 变化，整页重载才能回到题库列表
  await page.goto(URL + '/#/banks', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-action="new-bank"]', { timeout: 10000 });
  const trigger = await page.$('[data-action="new-bank"]');
  await trigger.click();
  await page.waitForTimeout(500);
  const focusedId = await page.evaluate(() => document.activeElement?.id || '');
  ok('打开弹窗后焦点落在名称输入框', focusedId === 'bankName', focusedId);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const backTo = await page.evaluate(() => document.activeElement?.dataset?.action || document.activeElement?.tagName || '');
  ok('关闭后焦点归还触发按钮', backTo === 'new-bank', backTo);

  console.log('\n[5] 静态资源压缩');
  // Playwright 的 request 会自动解压并改写 header，这里用原生请求量真实传输大小
  const http = require('node:http');
  const head = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: 'localhost', port: 4173, path: '/app.js', method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } },
      (res) => {
        res.resume();
        resolve({ enc: res.headers['content-encoding'], len: Number(res.headers['content-length']) });
      },
    );
    req.on('error', reject);
    req.end();
  });
  ok('app.js 返回 gzip', head.enc === 'gzip', String(head.enc));
  ok('压缩后体积小于 40KB', head.len > 0 && head.len < 40 * 1024, `${head.len} bytes`);

  await page.screenshot({ path: `${OUT}/desktop-banks.png`, fullPage: false });

  console.log('\n[6] 移动端');
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const mp = await mctx.newPage();
  const merrs = [];
  mp.on('pageerror', (e) => merrs.push(e.message));
  await mp.goto(URL, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(600);
  const tabbar = await mp.evaluate(() => {
    const t = document.querySelector('.tabbar');
    return { display: getComputedStyle(t).display, bottom: Math.round(innerHeight - t.getBoundingClientRect().bottom) };
  });
  ok('移动端底部导航吸附', tabbar.display !== 'none' && Math.abs(tabbar.bottom) <= 1, JSON.stringify(tabbar));
  const hintHidden = await mp.evaluate(() => {
    const h = document.querySelector('.kbd-hint');
    return h ? getComputedStyle(h).display : 'none';
  });
  ok('移动端无键盘提示', hintHidden === 'none', hintHidden);
  ok('移动端无 JS 报错', merrs.length === 0, merrs.join(' | '));
  await mp.screenshot({ path: `${OUT}/mobile-home.png` });

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  console.log('浏览器错误:', errs.length ? errs : '无');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩溃:', e.message);
  process.exit(1);
});
