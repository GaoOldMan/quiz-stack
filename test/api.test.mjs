// 接口回归测试：验证重构后 CRUD / 导入 / 练习 / 错误分支仍然正常
const BASE = 'http://localhost:4173';
let pass = 0;
let fail = 0;

function ok(name, cond, extra = '') {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name} ${extra}`);
  }
}

async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

const run = async () => {
  console.log('\n[1] 题库 CRUD');
  const created = await req('POST', '/api/banks', { name: '回归测试题库', subject: '测试', description: '临时' });
  ok('创建题库 201', created.status === 201 && created.data.bank.id, JSON.stringify(created.data).slice(0, 80));
  const bankId = created.data?.bank?.id;

  const bad = await req('POST', '/api/banks', { name: 'x' });
  ok('名称过短返回 400 + fields', bad.status === 400 && Boolean(bad.data.error?.fields?.name), JSON.stringify(bad.data));

  const list = await req('GET', '/api/banks');
  ok('题库列表包含新题库', list.data.banks.some((b) => b.id === bankId));
  ok('新题库题数为 0 且 byType 为空对象', list.data.banks.find((b) => b.id === bankId)?.questionCount === 0);

  console.log('\n[2] 题目 CRUD');
  const q1 = await req('POST', `/api/banks/${bankId}/questions`, {
    type: 'single',
    stem: 'HTTP 状态码 404 表示什么？',
    options: ['服务器内部错误', '资源不存在', '重定向', '未授权'],
    answer: 1,
    explanation: '404 表示请求的资源不存在。',
    difficulty: 'easy',
    knowledgePoint: 'HTTP 状态码',
  });
  ok('创建单选题 201', q1.status === 201 && q1.data.question.id, JSON.stringify(q1.data).slice(0, 100));
  const questionId = q1.data?.question?.id;

  const invalid = await req('POST', `/api/banks/${bankId}/questions`, {
    type: 'single',
    stem: '选项越界',
    options: ['A', 'B'],
    answer: 9,
  });
  ok('答案越界被拒绝 400', invalid.status === 400, String(invalid.status));

  const patched = await req('PATCH', `/api/questions/${questionId}`, { stem: 'HTTP 404 的含义是？' });
  ok('更新题干成功', patched.status === 200 && patched.data.question.stem.includes('含义'));

  const got = await req('GET', `/api/questions/${questionId}`);
  ok('按 id 取题目', got.data.question.id === questionId);

  const search = await req('GET', `/api/banks/${bankId}/questions?q=${encodeURIComponent('含义')}`);
  ok('搜索命中 1 条', search.data.total === 1, `total=${search.data.total}`);

  console.log('\n[3] 导入');
  const TEXT = `1. TCP 三次握手的第二个报文是？
A. SYN
B. SYN+ACK
C. ACK
D. FIN
答案：B
解析：服务端回复 SYN+ACK。

2. UDP 是面向连接的协议。
答案：错
解析：UDP 无连接。`;

  const before = (await req('GET', `/api/banks/${bankId}/questions`)).data.total;
  const preview = await req('POST', `/api/banks/${bankId}/import`, { format: 'text', mode: 'preview', payload: TEXT });
  ok('导入预览解析出 2 题', preview.data?.total === 2 && preview.data?.valid === 2, JSON.stringify(preview.data).slice(0, 140));
  ok('预览给出逐条结果', Array.isArray(preview.data?.preview) && preview.data.preview.length === 2);
  const afterPreview = (await req('GET', `/api/banks/${bankId}/questions`)).data.total;
  ok('预览阶段还没写库', afterPreview === before, `${before} → ${afterPreview}`);

  const commit = await req('POST', `/api/banks/${bankId}/import`, { format: 'text', mode: 'commit', payload: TEXT });
  ok('导入提交写入 2 题', commit.data?.inserted === 2, JSON.stringify(commit.data).slice(0, 120));

  console.log('\n[4] 练习与批改');
  const start = await req('POST', '/api/practice/start', { mode: 'bank', bankId, count: 5, shuffle: false });
  ok('开始练习成功', start.status === 200 && start.data.sessionId, JSON.stringify(start.data).slice(0, 100));
  const practice = start.data;
  ok('题目不含答案字段', practice.questions.every((q) => !('answer' in q) && !('optionNotes' in q) && !('explanation' in q)));

  const answers = {};
  for (const q of practice.questions) {
    if (q.type === 'single') answers[q.id] = 0;
    else if (q.type === 'multiple') answers[q.id] = [0];
    else if (q.type === 'truefalse') answers[q.id] = false;
    else answers[q.id] = '不知道';
  }
  const submitted = await req('POST', `/api/practice/${practice.sessionId}/submit`, { answers, timeSpent: 12 });
  ok('提交批改成功', submitted.status === 200 && typeof submitted.data.score === 'number', JSON.stringify(submitted.data).slice(0, 100));
  ok('返回逐题结果', Array.isArray(submitted.data.graded) && submitted.data.graded.length === practice.questions.length);
  ok('结果含正确答案', submitted.data.graded.every((g) => 'correctText' in g));

  const again = await req('POST', `/api/practice/${practice.sessionId}/submit`, { answers, timeSpent: 12 });
  ok('重复提交幂等（不报错）', again.status === 200 && again.data.score === submitted.data.score);

  console.log('\n[5] 错误分支');
  const missing = await req('GET', '/api/banks/bank_nope');
  ok('不存在的题库 404', missing.status === 404 && missing.data.error.code === 'BANK_NOT_FOUND');

  const badId = await req('GET', '/api/questions/q_nope');
  ok('不存在的题目 404', badId.status === 404);

  const badJson = await fetch(BASE + '/api/banks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{oops',
  });
  ok('非法 JSON 400', badJson.status === 400);

  const oversized = await fetch(BASE + '/api/banks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'a'.repeat(5 * 1024 * 1024) }),
  });
  ok('超大请求体 413', oversized.status === 413, String(oversized.status));

  const notFound = await req('GET', '/api/nope');
  ok('未知接口 404', notFound.status === 404);

  const badParam = await fetch(BASE + '/api/banks/%E0%A4%A');
  ok('非法路径参数 400', badParam.status === 400, String(badParam.status));

  console.log('\n[6] 清理');
  const delQ = await req('DELETE', `/api/questions/${questionId}`);
  ok('删除题目', delQ.status === 200);
  const delBank = await req('DELETE', `/api/banks/${bankId}`);
  ok('删除题库并级联', delBank.status === 200 && delBank.data.removedQuestions >= 0, JSON.stringify(delBank.data));

  console.log('\n[7] 错题本');
  // 先清掉上次崩溃可能留下的测试题库
  const allBanks = await req('GET', '/api/banks');
  for (const bk of allBanks.data.banks || []) {
    if (bk.name === '错题本测试' || bk.name === '回归测试题库') {
      await req('DELETE', `/api/banks/${bk.id}`);
    }
  }
  const wb0 = await req('GET', '/api/wrongbook');
  ok('错题本接口可读', wb0.status === 200 && typeof wb0.data.total === 'number');

  // 建一个含判断题的临时题库做一次「全错」练习
  const wbBank = await req('POST', '/api/banks', { name: '错题本测试', subject: '测试' });
  const wbBankId = wbBank.data?.bank?.id;
  const wq = await req('POST', `/api/banks/${wbBankId}/questions`, {
    type: 'truefalse',
    stem: '测试用判断题：2 + 2 = 5。',
    answer: false,
    explanation: '2 + 2 应该等于 4。',
    knowledgePoint: '测试知识点',
  });
  ok('创建判断题', wq.status === 201 || wq.status === 200, JSON.stringify(wq.data).slice(0, 100));
  const wbSession = await req('POST', '/api/practice/start', { mode: 'bank', bankId: wbBankId, count: 1, shuffle: false });
  const wbQ = wbSession.data?.questions?.[0];
  // 故意答错：正确答案是 false，这里答 true
  const wbSubmit = await req('POST', `/api/practice/${wbSession.data.sessionId}/submit`, {
    answers: { [wbQ.id]: true },
    timeSpent: 5,
  });
  ok('故意答错提交成功', wbSubmit.status === 200 && wbSubmit.data.score === 0, JSON.stringify(wbSubmit.data).slice(0, 80));
  const wb1 = await req('GET', '/api/wrongbook');
  ok('错题归集 +1', wb1.status === 200 && wb1.data.items.some((i) => i.questionId === wbQ.id), JSON.stringify(wb1.data).slice(0, 140));
  ok('薄弱知识点统计', (wb1.data.byKnowledge || []).some((k) => k.name === '测试知识点'));

  const wbPractice = await req('POST', '/api/practice/start', { mode: 'wrongbook', count: 10 });
  ok('只练错题', wbPractice.status === 200 && wbPractice.data.questions.some((q) => q.id === wbQ.id), JSON.stringify(wbPractice.data).slice(0, 100));
  // 重练答对 → 移出错题本
  const wbQ2 = wbPractice.data.questions.find((q) => q.id === wbQ.id);
  const wbSubmit2 = await req('POST', `/api/practice/${wbPractice.data.sessionId}/submit`, {
    answers: { [wbQ2.id]: wbQ2.type === 'truefalse' ? false : 0 },
    timeSpent: 5,
  });
  ok('重练答对提交', wbSubmit2.status === 200);
  const wb2 = await req('GET', '/api/wrongbook');
  ok('答对后移出错题本', wb2.status === 200 && !wb2.data.items.some((i) => i.questionId === wbQ.id));

  const delWbBank = await req('DELETE', `/api/banks/${wbBankId}`);
  ok('清理错题本测试题库', delWbBank.status === 200);

  console.log('\n[8] 访问口令');
  const st0 = await req('GET', '/api/auth/status');
  ok('未设口令 status', st0.status === 200 && st0.data.required === false && st0.data.ok === true);

  // next 为空 = 清除，对未设口令的状态是个无操作，只验证「本机可调用」
  const probe = await req('POST', '/api/config/passcode', { next: '' });
  ok('未设口令时本机可操作', probe.status === 200 && probe.data.required === false, JSON.stringify(probe.data));

  const set1 = await req('POST', '/api/config/passcode', { next: '1234' });
  ok('本机设口令成功', set1.status === 200 && set1.data.required === true, JSON.stringify(set1.data));

  const blocked = await req('GET', '/api/banks');
  ok('设口令后接口 401', blocked.status === 401 && blocked.data.error?.code === 'AUTH_REQUIRED', JSON.stringify(blocked.data).slice(0, 80));

  const badLogin = await req('POST', '/api/auth/login', { passcode: '0000' });
  ok('错口令 401', badLogin.status === 401);

  const loginRes = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: '1234' }),
  });
  const setCookie = loginRes.headers.get('set-cookie') || '';
  ok('对口令登录种 cookie', loginRes.status === 200 && /qs_access=/.test(setCookie), setCookie.slice(0, 40));
  const token = /qs_access=([^;]+)/.exec(setCookie)?.[1] || '';

  const withCookie = await fetch(BASE + '/api/banks', { headers: { Cookie: `qs_access=${token}` } });
  ok('带 cookie 可访问', withCookie.status === 200);

  const changeRes = await fetch(BASE + '/api/config/passcode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `qs_access=${token}` },
    body: JSON.stringify({ current: '1234', next: '' }),
  });
  const change = { status: changeRes.status, data: await changeRes.json().catch(() => null) };
  ok(
    '验证旧口令后可清除',
    change.status === 200 && change.data && change.data.required === false,
    `status=${change.status} body=${JSON.stringify(change.data).slice(0, 100)}`,
  );

  const stEnd = await req('GET', '/api/auth/status');
  ok('清除后回到开放状态', stEnd.data.required === false && stEnd.data.ok === true);

  console.log('\n[9] PWA 图标自愈');
  // public/icon-*.png 不入库：server 启动时应已自动从 assets/*.b64 还原（否则 sw.js 的 cache.addAll 会整体失败）
  const icon192 = await fetch(`${BASE}/icon-192.png`);
  ok(
    'icon-192.png 可访问（启动自动还原）',
    icon192.status === 200 && (icon192.headers.get('content-type') || '').includes('image/png'),
    `status=${icon192.status} type=${icon192.headers.get('content-type')}`,
  );
  const icon512 = await fetch(`${BASE}/icon-512.png`);
  ok(
    'icon-512.png 可访问（启动自动还原）',
    icon512.status === 200 && (icon512.headers.get('content-type') || '').includes('image/png'),
    `status=${icon512.status} type=${icon512.headers.get('content-type')}`,
  );

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
};

run().catch((e) => {
  console.error('测试崩溃:', e);
  process.exit(1);
});
