/* =========================================================
   题栈 · 前端应用
   无框架：哈希路由 + 视图渲染 + 事件委托
   ========================================================= */

import { hostedGenerate, hostedGrade, hostedReady, initHosted } from './hosted.js';

const $ = (id) => document.getElementById(id);

const TYPE = {
  single: { label: '单选题', short: '单选' },
  multiple: { label: '多选题', short: '多选' },
  truefalse: { label: '判断题', short: '判断' },
  fill: { label: '填空题', short: '填空' },
  short: { label: '简答题', short: '简答' },
};
const DIFFICULTY = { easy: '入门', medium: '进阶', hard: '挑战' };
const LETTERS = 'ABCDEF';

const S = {
  screen: 'route',
  route: { name: 'practice', bankId: null },
  data: {
    banks: [], providers: [], presets: {}, overview: {}, attempts: [],
    config: {}, types: [], difficulties: [],
  },
  bank: null,
  list: { items: [], total: 0, page: 1, size: 20, pages: 1, q: '', type: '', difficulty: '' },
  practice: null,
  result: null,
  resultFilter: 'all',
  timerId: null,
  elapsed: 0,
  practiceTab: 'bank',
  pickedBankId: null,
  editor: null,
  importState: null,
  searchTimer: null,
};

/* ------------------------------ 工具 ------------------------------ */

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const pad2 = (n) => String(n).padStart(2, '0');

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(r)}` : `${pad2(m)}:${pad2(r)}`;
}

function fmtDuration(sec) {
  const s = Math.round(sec || 0);
  if (!s) return '';
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} 分 ${r} 秒` : `${m} 分钟`;
}

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `今天 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const diff = (now - d) / 86400000;
  if (diff < 7) return `${Math.max(1, Math.floor(diff))} 天前`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function fmtScore(n) {
  const v = Math.round(Number(n) * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

class ApiError extends Error {
  constructor(message, { code = '', hint = '', fields = null, status = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.hint = hint;
    this.fields = fields;
    this.status = status;
  }
}

/** 普通接口的超时；调用大模型的接口单独传更长的值 */
const API_TIMEOUT = 20000;
/** 出题/阅卷要走模型，服务端本身给了 150 秒，这里留一点余量 */
const AI_TIMEOUT = 190000;

async function api(path, { method = 'GET', body, timeout = API_TIMEOUT } = {}) {
  if (navigator.onLine === false) {
    throw new ApiError('当前设备处于离线状态', {
      code: 'OFFLINE',
      hint: '网络恢复后再试；如果用的是本地服务，请确认它在运行。',
    });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new ApiError('请求超时', {
        code: 'TIMEOUT',
        hint: `超过 ${Math.round(timeout / 1000)} 秒没有响应，服务可能卡住了，请稍后重试。`,
      });
    }
    throw new ApiError('连不上本地服务', {
      code: 'NETWORK_ERROR',
      hint: '请确认服务仍在运行（在项目目录执行 node server.js）后刷新页面。',
    });
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      /* 非 JSON 响应 */
    }
  }
  if (!res.ok) {
    const info = data?.error || {};
    throw new ApiError(info.message || `请求失败（HTTP ${res.status}）`, {
      code: info.code || '',
      hint: info.hint || info.detail || '',
      fields: info.fields || null,
      status: res.status,
    });
  }
  return data;
}

function toast(message, tone = 'info', duration = 3200) {
  const box = $('toasts');
  const node = document.createElement('div');
  node.className = `toast${tone === 'error' ? ' toast--error' : tone === 'ok' ? ' toast--ok' : ''}`;
  node.textContent = message;
  box.appendChild(node);
  setTimeout(() => {
    node.classList.add('is-out');
    setTimeout(() => node.remove(), 220);
  }, duration);
}

function errorText(err) {
  if (err instanceof ApiError) return err.hint ? `${err.message}（${err.hint}）` : err.message;
  return String(err?.message || err);
}

/* ------------------------------ 弹窗 ------------------------------ */

const modal = () => $('modal');

/** 打开弹窗前的焦点，关闭后归还，键盘用户不会丢失位置 */
let modalReturnFocus = null;

function openModal({ title, body, foot, onMount }) {
  modalReturnFocus = document.activeElement;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = body;
  $('modalFoot').innerHTML = foot || '';
  const dlg = modal();
  if (!dlg.open) dlg.showModal();
  $('modalBody').scrollTop = 0;
  if (onMount) onMount();

  // 桌面端把光标放进第一个输入框，省一次点击；移动端不主动弹键盘
  const wide = window.matchMedia('(min-width: 861px)').matches;
  const first = wide
    ? $('modalBody').querySelector('input:not([type="hidden"]):not([disabled]), textarea, select')
    : null;
  if (first) first.focus({ preventScroll: true });
}

function closeModal() {
  const dlg = modal();
  if (dlg.open) dlg.close();
  if (modalReturnFocus && document.contains(modalReturnFocus)) {
    modalReturnFocus.focus({ preventScroll: true });
  }
  modalReturnFocus = null;
}

function confirmAction({ title, body, okText = '确认', danger = true }) {
  return new Promise((resolve) => {
    const dlg = $('confirm');
    $('confirmTitle').textContent = title;
    $('confirmBody').textContent = body;
    const ok = $('confirmOk');
    ok.textContent = okText;
    ok.className = `btn ${danger ? 'btn--danger' : 'btn--primary'}`;

    const done = (val) => {
      ok.removeEventListener('click', onOk);
      $('confirmCancel').removeEventListener('click', onCancel);
      dlg.removeEventListener('cancel', onCancel);
      if (dlg.open) dlg.close();
      resolve(val);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);

    ok.addEventListener('click', onOk);
    $('confirmCancel').addEventListener('click', onCancel);
    dlg.addEventListener('cancel', onCancel);
    if (!dlg.open) dlg.showModal();
  });
}

/* ------------------------------ 顶栏状态 ------------------------------ */

function activeProvider() {
  return (S.data.providers || []).find((p) => p.active) || null;
}

function updateChrome() {
  const p = activeProvider();
  const chip = $('modelChip');
  const text = $('modelChipText');
  const hosted = hostedReady();

  if (p && p.ready) {
    chip.dataset.state = 'ok';
    text.textContent = p.name;
  } else if (hosted) {
    chip.dataset.state = 'ok';
    text.textContent = '托管模型 · 免 Key';
  } else if (p) {
    chip.dataset.state = 'warn';
    text.textContent = `${p.name} · 缺 Key`;
  } else {
    chip.dataset.state = 'none';
    text.textContent = '未配置模型';
  }

  chip.title = p && p.ready
    ? `${p.name} · ${p.model}`
    : hosted
      ? '使用托管模型出题，无需配置 Key（在发布后的网址里可用）'
      : p
        ? `${p.name} · 缺 Key`
        : '去设置里配置模型';
}

function setNav(name) {
  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.classList.toggle('is-active', a.dataset.nav === name);
  });
}

function setScreen(screen) {
  S.screen = screen;
  document.body.dataset.screen = screen;
  if (screen !== 'route') setNav('');
}

/* ------------------------------ 启动 / 刷新 ------------------------------ */

/* ------------------------- 访问口令门 ------------------------- */

function paintGate() {
  document.body.classList.add('is-gate');
  setScreen('gate');
  $('app').innerHTML = `
  <div class="page" style="max-width:420px;margin:14vh auto 0">
    <div class="card" style="padding:28px 24px;text-align:center">
      <h1 style="font-size:20px;margin:0 0 6px">需要访问口令</h1>
      <p class="tiny" style="margin-bottom:16px">这个站点开了口令保护，输入口令后才能使用。</p>
      <div class="field">
        <input class="input" id="gatePasscode" type="password" placeholder="访问口令" autocomplete="current-password">
      </div>
      <p class="field__error" id="gateErr" hidden></p>
      <button class="btn btn--primary btn--block" type="button" id="gateGo">进入</button>
    </div>
  </div>`;
  const go = async () => {
    const input = $('gatePasscode');
    const err = $('gateErr');
    err.hidden = true;
    try {
      await api('/api/auth/login', { method: 'POST', body: { passcode: input.value } });
      location.reload();
    } catch (e) {
      err.textContent = errorText(e);
      err.hidden = false;
      input.focus();
      input.select();
    }
  };
  $('gateGo').addEventListener('click', go);
  $('gatePasscode').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go();
  });
  $('gatePasscode').focus();
}

/* ------------------------- 答题进度暂存 ------------------------- */

const PROGRESS_KEY = 'qs_progress';

function saveProgress() {
  const p = S.practice;
  if (!p || S.result) return;
  try {
    localStorage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        sessionId: p.sessionId,
        title: p.title,
        source: p.source,
        notice: p.notice,
        meta: p.meta,
        questions: p.questions,
        answers: p.answers,
        elapsed: S.elapsed || 0,
        savedAt: Date.now(),
      }),
    );
  } catch {
    /* 存储满了就算了，不影响答题 */
  }
}

function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved?.sessionId || !Array.isArray(saved.questions) || !saved.questions.length) return null;
    return saved;
  } catch {
    return null;
  }
}

function clearProgress() {
  try {
    localStorage.removeItem(PROGRESS_KEY);
  } catch {
    /* ignore */
  }
}

async function boot() {
  bindGlobal();
  try {
    // 口令门：需要口令且还没通过时，不加载应用
    const auth = await api('/api/auth/status');
    if (auth.required && !auth.ok) {
      paintGate();
      return;
    }
    await initHosted();
    const d = await api('/api/bootstrap');
    Object.assign(S.data, d);
    S.pickedBankId = d.banks[0]?.id || null;
    updateChrome();
    route();
  } catch (err) {
    $('app').innerHTML = `
      <div class="empty" style="margin-top:12vh">
        <h3>加载失败</h3>
        <p>${esc(errorText(err))}</p>
        <div class="empty__actions">
          <button class="btn btn--primary" type="button" onclick="location.reload()">重新加载</button>
        </div>
      </div>`;
  }
}

async function refreshData() {
  const d = await api('/api/bootstrap');
  Object.assign(S.data, d);
  updateChrome();
}

/* ------------------------------ 路由 ------------------------------ */

function parseRoute() {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  if (!raw) return { name: 'practice', bankId: null };
  const [name, id] = raw.split('/');
  if (name === 'banks' && id) return { name: 'bank', bankId: decodeURIComponent(id) };
  if (['practice', 'banks', 'settings'].includes(name)) return { name, bankId: null };
  return { name: 'practice', bankId: null };
}

function route() {
  const r = parseRoute();
  S.route = r;
  setScreen('route');
  setNav(r.name === 'bank' ? 'banks' : r.name);
  if (r.name === 'bank') renderBankDetail(r.bankId);
  else if (r.name === 'banks') renderBanks();
  else if (r.name === 'settings') renderSettings();
  else renderPractice();
}

/* ============================================================
   练习页
   ============================================================ */

function renderPractice() {
  const o = S.data.overview || {};
  const banks = S.data.banks || [];
  const p = activeProvider();
  const wb = S.data.wrongbook || { total: 0, byKnowledge: [] };
  const resumeData = loadProgress();

  const attemptRows = (S.data.attempts || []).map((a) => `
    <div class="attempt-row">
      <span class="attempt-row__title">${esc(a.title)}</span>
      <span class="attempt-row__score">${a.percent}%</span>
      <time>${esc(fmtDate(a.at))}</time>
    </div>`).join('');

  $('app').innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <p class="eyebrow">练习</p>
        <h1>今天练点什么</h1>
        <p class="page-head__sub">从已有题库随机抽题，或让 AI 现场出一套卷子。</p>
      </div>
      <a class="btn btn--ghost" href="#/banks">管理题库</a>
    </div>

    <div class="overview">
      <div class="stat-card"><b>${o.bankCount || 0}</b><span>个题库</span></div>
      <div class="stat-card"><b>${o.questionCount || 0}</b><span>道题目</span></div>
      <div class="stat-card"><b>${o.attemptCount || 0}</b><span>次练习</span></div>
      <div class="stat-card"><b>${o.avgPercent == null ? '—' : `${o.avgPercent}%`}</b><span>平均分</span></div>
    </div>

    ${
      resumeData
        ? `<div class="card resume-card">
      <div>
        <b>有未完成的练习</b>
        <p class="tiny">${esc(resumeData.title)} · 已答 ${Object.keys(resumeData.answers || {}).length}/${resumeData.questions.length} 题</p>
      </div>
      <div class="resume-card__actions">
        <button class="btn btn--soft btn--sm" type="button" data-action="discard-progress">放弃</button>
        <button class="btn btn--primary btn--sm" type="button" data-action="resume-progress">继续作答</button>
      </div>
    </div>`
        : ''
    }

    <div class="card practice-card section">
      <div class="segmented practice-tabs" role="tablist">
        <button type="button" data-action="practice-tab" data-tab="bank" class="${S.practiceTab === 'bank' ? 'is-active' : ''}">从题库练习</button>
        <button type="button" data-action="practice-tab" data-tab="ai" class="${S.practiceTab === 'ai' ? 'is-active' : ''}">AI 出题练习</button>
        <button type="button" data-action="practice-tab" data-tab="wrong" class="${S.practiceTab === 'wrong' ? 'is-active' : ''}">错题本${wb.total ? ` ${wb.total}` : ''}</button>
      </div>
      <div id="practicePane">${practicePane(banks, p)}</div>
    </div>

    <section class="section">
      <div class="section__head">
        <h2 class="section__title">最近练习</h2>
        <span class="tiny">${o.attemptCount ? `共 ${o.attemptCount} 次` : ''}</span>
      </div>
      ${attemptRows ? `<div class="attempt-list">${attemptRows}</div>` : `<div class="empty">还没有练习记录，做完一套就会出现在这里。</div>`}
    </section>
  </div>`;
}

function practicePane(banks, provider) {
  if (S.practiceTab === 'ai') return aiPane(provider);
  if (S.practiceTab === 'wrong') return wrongPane();
  void banks;
  void provider;

  if (!banks.length) {
    return `<div class="empty">
      <h3>还没有题库</h3>
      <p>先建一个题库，再往里面加题目或导入现成的题目。</p>
      <div class="empty__actions">
        <button class="btn btn--primary" type="button" data-action="new-bank">新建题库</button>
        <a class="btn btn--ghost" href="#/banks">去题库页</a>
      </div>
    </div>`;
  }

  const picked = banks.find((b) => b.id === S.pickedBankId) || banks[0];
  const max = Math.max(1, picked.questionCount || 0);
  const count = Math.max(1, Math.min(S.data.config.defaultCount || 8, max));

  return `<div class="practice-pane">
    <div class="field">
      <span class="field__label">选择题库</span>
      <div class="bank-picker">
        ${banks.map((b) => `
          <label class="bank-option">
            <input type="radio" name="pickBank" value="${esc(b.id)}" ${b.id === picked.id ? 'checked' : ''}>
            <span class="bank-option__body">
              <span class="bank-option__name">${esc(b.name)}</span>
              <span class="bank-option__meta">${b.questionCount} 道题${b.subject ? ` · ${esc(b.subject)}` : ''}</span>
            </span>
            <span class="bank-option__dot"></span>
          </label>`).join('')}
      </div>
    </div>
    <div class="inline-fields">
      <div class="field">
        <label class="field__label" for="bankCount">题目数量</label>
        <input class="input" id="bankCount" type="number" min="1" max="${max}" value="${count}" inputmode="numeric">
      </div>
      <div class="field">
        <span class="field__label">选项</span>
        <label class="switch"><input type="checkbox" id="shuffle" checked><span>随机打乱顺序</span></label>
      </div>
    </div>
    <button class="btn btn--primary btn--lg btn--block" type="button" data-action="start-bank">开始练习</button>
  </div>`;
}

function wrongPane() {
  const wb = S.data.wrongbook || { total: 0, byKnowledge: [] };

  if (!wb.total) {
    return `<div class="empty">
      <h3>错题本是空的</h3>
      <p>做完练习后，答错和漏选的题会自动收进来，方便你针对性重练。</p>
    </div>`;
  }

  const knowledge = (wb.byKnowledge || [])
    .slice(0, 8)
    .map((k) => `<span class="tag">${esc(k.name)} · 错 ${k.count}</span>`)
    .join('');

  return `<div class="practice-pane">
    <div class="wrongbook-stats">
      <div class="stat-card"><b>${wb.total}</b><span>道错题</span></div>
      <div class="stat-card"><b>${(wb.byKnowledge || []).length}</b><span>个薄弱知识点</span></div>
    </div>
    ${knowledge ? `<div class="chips" style="margin-top:10px">${knowledge}</div>` : ''}
    <p class="tiny" style="margin-top:12px">重练时答对的题会自动移出错题本；再错就继续留着，错得多的题排前面。</p>
    <div class="inline-fields">
      <div class="field">
        <label class="field__label" for="wrongCount">抽题数量</label>
        <input class="input" id="wrongCount" type="number" min="1" max="50" value="${Math.min(wb.total, 10)}" inputmode="numeric">
      </div>
    </div>
    <button class="btn btn--primary btn--lg btn--block" type="button" data-action="start-wrong">开始错题重练</button>
  </div>`;
}

function aiPane(provider) {
  const hosted = hostedReady();
  const ready = Boolean(provider && provider.ready) || hosted;
  const typeChips = Object.entries(TYPE).map(([k, v], i) => `
    <label class="type-chip">
      <input type="checkbox" name="aiType" value="${k}" ${i === 0 ? 'checked' : ''}>
      <span>${v.label}</span>
    </label>`).join('');

  return `<div class="practice-pane">
    <div class="field">
      <label class="field__label" for="aiTopic">出题主题</label>
      <input class="input" id="aiTopic" maxlength="100" placeholder="例如：TCP 三次握手 / 细胞呼吸 / 闭包与作用域">
    </div>
    <div class="field">
      <span class="field__label">题型</span>
      <div class="type-grid">${typeChips}</div>
    </div>
    <div class="inline-fields">
      <div class="field">
        <label class="field__label" for="aiCount">题目数量</label>
        <input class="input" id="aiCount" type="number" min="1" max="20" value="6" inputmode="numeric">
      </div>
      <div class="field">
        <label class="field__label" for="aiDifficulty">难度</label>
        <select class="select" id="aiDifficulty">
          ${Object.entries(DIFFICULTY).map(([k, v]) => `<option value="${k}" ${k === 'medium' ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="field">
      <label class="field__label" for="aiExtra">其他要求（选填）</label>
      <textarea class="textarea" id="aiExtra" rows="2" maxlength="600" placeholder="例如：侧重新旧对比、多出辨析型干扰项、题干控制在 60 字内"></textarea>
    </div>
    ${ready ? '' : `<div class="ai-hint">
      <span>还没有可用的模型。</span>
      <span>去 <a href="#/settings">设置 · 模型</a> 里配置（本地 Ollama 无需 Key），或直接从题库练习。</span>
    </div>`}

    <button class="btn btn--primary btn--lg btn--block" type="button" data-action="start-ai" ${ready ? '' : 'disabled'}>
      生成并开始练习
    </button>
    <p class="tiny">当前模型：${
      provider && provider.ready ? esc(provider.name) : hosted ? '托管模型（免 Key）' : '未选择'
    }</p>
  </div>`;
}

/* ============================================================
   题库列表
   ============================================================ */

function renderBanks() {
  const banks = S.data.banks || [];

  const cards = banks.map((b) => {
    const dist = Object.entries(b.byType || {})
      .filter(([, n]) => n > 0)
      .map(([t, n]) => `<i style="width:${((n / Math.max(1, b.questionCount)) * 100).toFixed(1)}%" title="${TYPE[t]?.label || t} ${n} 道"></i>`)
      .join('');

    return `<article class="bank-card">
      <div class="bank-card__top">
        <h3 class="bank-card__name">${esc(b.name)}</h3>
        ${b.subject ? `<span class="tag">${esc(b.subject)}</span>` : ''}
      </div>
      <p class="bank-card__desc">${esc(b.description || '暂无描述')}</p>
      ${b.questionCount ? `<div class="dist">${dist}</div>` : ''}
      <div class="bank-card__stats">
        <span><b>${b.questionCount}</b> 道题</span>
        <span>练习 <b>${b.attemptCount || 0}</b> 次</span>
        ${b.lastScore != null ? `<span>最近 <b>${b.lastScore}%</b></span>` : ''}
        <span class="tiny">更新于 ${esc(fmtDate(b.updatedAt))}</span>
      </div>
      <div class="bank-card__foot">
        <button class="btn btn--primary btn--sm" type="button" data-action="practice-bank" data-id="${esc(b.id)}" ${b.questionCount ? '' : 'disabled'}>练习</button>
        <a class="btn btn--ghost btn--sm" href="#/banks/${encodeURIComponent(b.id)}">管理</a>
      </div>
    </article>`;
  }).join('');

  $('app').innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <p class="eyebrow">题库</p>
        <h1>题库与题目</h1>
        <p class="page-head__sub">共 ${banks.length} 个题库、${S.data.overview?.questionCount || 0} 道题目。</p>
      </div>
      <button class="btn btn--primary" type="button" data-action="new-bank">新建题库</button>
    </div>

    ${banks.length ? `<div class="bank-grid">${cards}</div>` : `<div class="empty">
      <h3>还没有题库</h3>
      <p>新建一个题库开始录入，或者从已有 JSON / 文本批量导入。</p>
      <div class="empty__actions">
        <button class="btn btn--primary" type="button" data-action="new-bank">新建题库</button>
      </div>
    </div>`}
  </div>`;
}

/* ============================================================
   题库详情
   ============================================================ */

async function renderBankDetail(bankId) {
  $('app').innerHTML = `
    <div class="page">
      <a class="back-link" href="#/banks">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>全部题库
      </a>
      <div class="boot"><div class="boot__spinner"></div><p>正在读取题库…</p></div>
    </div>`;

  try {
    S.list = { items: [], total: 0, page: 1, size: 20, pages: 1, q: '', type: '', difficulty: '' };
    const [{ bank }, qs] = await Promise.all([
      api(`/api/banks/${encodeURIComponent(bankId)}`),
      api(`/api/banks/${encodeURIComponent(bankId)}/questions?page=1&size=20`),
    ]);
    if (S.route.bankId !== bankId) return; // 期间切换了路由
    S.bank = bank;
    S.list.items = qs.items;
    S.list.total = qs.total;
    S.list.pages = qs.pages;
    paintBankDetail();
  } catch (err) {
    $('app').innerHTML = `
      <div class="page">
        <a class="back-link" href="#/banks">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>全部题库
        </a>
        <div class="empty">
          <h3>读不到这个题库</h3>
          <p>${esc(errorText(err))}</p>
        </div>
      </div>`;
  }
}

function paintBankDetail() {
  const b = S.bank;

  $('app').innerHTML = `
  <div class="page">
    <a class="back-link" href="#/banks">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>全部题库
    </a>

    <div class="page-head">
      <div>
        <div class="chips" style="margin-bottom:6px">
          ${b.subject ? `<span class="tag">${esc(b.subject)}</span>` : ''}
          <span class="tag" id="bankCountTag">${S.list.total} 道题</span>
        </div>
        <h1>${esc(b.name)}</h1>
        <p class="page-head__sub">${esc(b.description || '还没有填写描述')}</p>
      </div>
      <div class="chips">
        <button class="btn btn--primary btn--sm" type="button" data-action="practice-here" ${S.list.total ? '' : 'disabled'}>开始练习</button>
        <button class="btn btn--ghost btn--sm" type="button" data-action="edit-bank">编辑题库</button>
        <button class="btn btn--ghost btn--sm" type="button" data-action="delete-bank">删除</button>
      </div>
    </div>

    <div class="toolbar">
      <div class="search-box">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>
        <input class="input" id="qSearch" type="search" placeholder="搜索题干、知识点、标签" value="${esc(S.list.q)}">
      </div>
      <select class="select" id="qType" aria-label="按题型筛选">
        <option value="">全部题型</option>
        ${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${S.list.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}
      </select>
      <select class="select" id="qDiff" aria-label="按难度筛选">
        <option value="">全部难度</option>
        ${Object.entries(DIFFICULTY).map(([k, v]) => `<option value="${k}" ${S.list.difficulty === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <button class="btn btn--soft btn--sm" type="button" data-action="new-question">新增题目</button>
    </div>

    <div class="toolbar toolbar--secondary" style="margin-top:-4px">
      <button class="btn btn--ghost btn--sm" type="button" data-action="open-import">导入题目</button>
      <a class="btn btn--ghost btn--sm" href="/api/banks/${encodeURIComponent(b.id)}/export?format=json" download>导出 JSON</a>
      <a class="btn btn--ghost btn--sm" href="/api/banks/${encodeURIComponent(b.id)}/export?format=csv" download>导出 CSV</a>
      <button class="btn btn--ghost btn--sm" type="button" data-action="ai-to-bank">AI 生成到本题库</button>
    </div>

    <div id="qListWrap">${questionListHtml()}</div>
  </div>`;
}

function questionListHtml() {
  const { items, total, page, pages } = S.list;

  if (!total) {
    const filtered = Boolean(S.list.q || S.list.type || S.list.difficulty);
    return `<div class="empty">
      <h3>${filtered ? '没有匹配的题目' : '题库还是空的'}</h3>
      <p>${filtered ? '换个关键词或清空筛选条件试试。' : '手动新增、批量导入，或让 AI 按主题生成一批题目。'}</p>
      <div class="empty__actions">
        ${filtered
          ? `<button class="btn btn--ghost" type="button" data-action="clear-filter">清空筛选</button>`
          : `<button class="btn btn--primary" type="button" data-action="new-question">新增题目</button>
             <button class="btn btn--ghost" type="button" data-action="open-import">导入题目</button>`}
      </div>
    </div>`;
  }

  const rows = items.map((q, i) => {
    const idx = (page - 1) * S.list.size + i + 1;
    const acc = q.stats?.attempts ? Math.round((q.stats.correct / q.stats.attempts) * 100) : null;
    return `<div class="q-row" data-action="edit-question" data-id="${esc(q.id)}">
      <span class="q-row__no">${idx}</span>
      <div class="q-row__main">
        <div class="q-row__stem">${esc(q.stem)}</div>
        <div class="q-row__meta">
          <span class="tag tag--accent">${TYPE[q.type]?.label || q.type}</span>
          <span class="tag">${DIFFICULTY[q.difficulty] || '进阶'}</span>
          ${q.knowledgePoint ? `<span class="tag">${esc(q.knowledgePoint)}</span>` : ''}
          ${(q.tags || []).slice(0, 2).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}
          ${acc != null ? `<span class="tiny">正确率 ${acc}%</span>` : ''}
        </div>
      </div>
      <div class="q-row__actions">
        <button class="icon-btn" type="button" data-action="delete-question" data-id="${esc(q.id)}" aria-label="删除题目">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>
        </button>
      </div>
    </div>`;
  }).join('');

  return `<div class="q-list">${rows}</div>
    <div class="load-more">
      ${page < pages
        ? `<button class="btn btn--ghost btn--sm" type="button" data-action="load-more">加载更多（剩 ${total - items.length} 道）</button>`
        : `<span class="tiny">共 ${total} 道题</span>`}
    </div>`;
}

async function loadQuestions({ append = false } = {}) {
  const bankId = S.bank?.id;
  if (!bankId) return;
  const page = append ? S.list.page + 1 : 1;
  const params = new URLSearchParams({
    page: String(page),
    size: String(S.list.size),
    q: S.list.q,
    type: S.list.type,
    difficulty: S.list.difficulty,
  });
  try {
    const res = await api(`/api/banks/${encodeURIComponent(bankId)}/questions?${params}`);
    S.list.items = append ? [...S.list.items, ...res.items] : res.items;
    S.list.total = res.total;
    S.list.page = res.page;
    S.list.pages = res.pages;
    const wrap = $('qListWrap');
    if (wrap) wrap.innerHTML = questionListHtml();

    // 头部题数与「开始练习」可用状态也要跟着更新（列表之外的元素）
    const tag = $('bankCountTag');
    if (tag) tag.textContent = `${res.total} 道题`;
    const startBtn = document.querySelector('[data-action="practice-here"]');
    if (startBtn) startBtn.disabled = res.total === 0;
  } catch (err) {
    toast(errorText(err), 'error');
  }
}

/* ============================================================
   题库编辑
   ============================================================ */

function openBankEditor(bank) {
  const isEdit = Boolean(bank);
  openModal({
    title: isEdit ? '编辑题库' : '新建题库',
    body: `
      <div class="field" id="bankNameField">
        <label class="field__label" for="bankName">题库名称 <span style="color:var(--danger)">*</span></label>
        <input class="input" id="bankName" maxlength="60" value="${esc(bank?.name || '')}" placeholder="例如：计算机网络基础">
        <p class="field__error" id="bankNameErr" hidden></p>
      </div>
      <div class="field">
        <label class="field__label" for="bankSubject">分类 / 学科</label>
        <input class="input" id="bankSubject" maxlength="30" value="${esc(bank?.subject || '')}" placeholder="例如：计算机、生物、英语">
      </div>
      <div class="field">
        <label class="field__label" for="bankDesc">描述</label>
        <textarea class="textarea" id="bankDesc" rows="2" maxlength="300" placeholder="这个题库覆盖哪些内容">${esc(bank?.description || '')}</textarea>
      </div>`,
    foot: `
      <button class="btn btn--ghost" type="button" data-close>取消</button>
      <button class="btn btn--primary" type="button" id="bankSave">${isEdit ? '保存' : '创建'}</button>`,
    onMount: () => {
      $('bankName').focus();
      $('bankSave').addEventListener('click', async () => {
        const name = $('bankName').value.trim();
        const errBox = $('bankNameErr');
        if (name.length < 2) {
          errBox.textContent = '题库名称至少需要 2 个字。';
          errBox.hidden = false;
          $('bankNameField').classList.add('has-error');
          return;
        }
        const payload = { name, subject: $('bankSubject').value.trim(), description: $('bankDesc').value.trim() };
        const btn = $('bankSave');
        btn.disabled = true;
        try {
          if (isEdit) {
            await api(`/api/banks/${encodeURIComponent(bank.id)}`, { method: 'PATCH', body: payload });
            toast('题库已更新', 'ok');
            closeModal();
            await refreshData();
            if (S.bank?.id === bank.id) {
              S.bank = { ...S.bank, ...payload };
              paintBankDetail();
            }
          } else {
            const res = await api('/api/banks', { method: 'POST', body: payload });
            toast('题库已创建', 'ok');
            closeModal();
            await refreshData();
            location.hash = `#/banks/${encodeURIComponent(res.bank.id)}`;
          }
        } catch (err) {
          errBox.textContent = errorText(err);
          errBox.hidden = false;
          $('bankNameField').classList.add('has-error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}

/* ============================================================
   题目编辑器
   ============================================================ */

function blankEditor(question) {
  const q = question || {};
  const type = q.type || 'single';
  const options = (q.options && q.options.length ? q.options : ['', '', '', '']).map((text, i) => ({
    text,
    note: (q.optionNotes || [])[i] || '',
  }));
  return {
    id: q.id || null,
    type,
    stem: q.stem || '',
    options,
    correct: new Set(Array.isArray(q.answer) ? q.answer : []),
    tf: typeof q.answer === 'boolean' ? q.answer : true,
    fillText: type === 'fill' && Array.isArray(q.answer) ? q.answer.join('\n') : '',
    shortAnswer: type === 'short' ? q.answer || '' : '',
    keyPoints: (q.keyPoints || []).join('\n'),
    explanation: q.explanation || '',
    errorTip: q.errorTip || '',
    knowledgePoint: q.knowledgePoint || '',
    difficulty: q.difficulty || 'medium',
    tags: (q.tags || []).join(', '),
  };
}

function openQuestionEditor(question) {
  S.editor = blankEditor(question);
  const isEdit = Boolean(question);

  openModal({
    title: isEdit ? '编辑题目' : '新增题目',
    body: `
      <div class="field">
        <span class="field__label">题型</span>
        <div class="segmented" id="qTypeSeg">
          ${Object.entries(TYPE).map(([k, v]) => `<button type="button" data-qtype="${k}" class="${S.editor.type === k ? 'is-active' : ''}">${v.label}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="qStem">题干 <span style="color:var(--danger)">*</span></label>
        <textarea class="textarea" id="qStem" rows="3" placeholder="题干内容；填空题用 ____ 表示空位">${esc(S.editor.stem)}</textarea>
        <p class="field__error" id="qStemErr" hidden></p>
      </div>
      <div id="qTypeFields"></div>
      <div class="field-row">
        <div class="field">
          <label class="field__label" for="qDifficulty">难度</label>
          <select class="select" id="qDifficulty">
            ${Object.entries(DIFFICULTY).map(([k, v]) => `<option value="${k}" ${S.editor.difficulty === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="qKnowledge">知识点</label>
          <input class="input" id="qKnowledge" maxlength="40" value="${esc(S.editor.knowledgePoint)}" placeholder="例如：TCP 握手">
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="qExplanation">解析</label>
        <textarea class="textarea" id="qExplanation" rows="3" maxlength="400" placeholder="讲清为什么是这个答案">${esc(S.editor.explanation)}</textarea>
      </div>
      <div class="field">
        <label class="field__label" for="qErrorTip">易错点（选填）</label>
        <input class="input" id="qErrorTip" maxlength="160" value="${esc(S.editor.errorTip)}" placeholder="学生最可能错在哪里">
      </div>
      <div class="field">
        <label class="field__label" for="qTags">标签（逗号分隔，选填）</label>
        <input class="input" id="qTags" value="${esc(S.editor.tags)}" placeholder="TCP, 面试">
      </div>
      <p class="field__error" id="qSaveErr" hidden></p>`,
    foot: `
      <button class="btn btn--ghost" type="button" data-close>取消</button>
      <button class="btn btn--primary" type="button" id="qSave">${isEdit ? '保存修改' : '保存题目'}</button>`,
    onMount: () => {
      paintTypeFields();
      $('qStem').focus();

      $('qTypeSeg').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-qtype]');
        if (!btn) return;
        S.editor.type = btn.dataset.qtype;
        $('qTypeSeg').querySelectorAll('button').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.qtype === S.editor.type);
        });
        paintTypeFields();
      });

      $('qSave').addEventListener('click', saveQuestion);
    },
  });
}

function paintTypeFields() {
  const ed = S.editor;
  const wrap = $('qTypeFields');
  if (!wrap) return;

  if (ed.type === 'single' || ed.type === 'multiple') {
    const multi = ed.type === 'multiple';
    wrap.innerHTML = `
      <div class="field">
        <span class="field__label">选项与答案 <span style="color:var(--danger)">*</span></span>
        <p class="field__hint">点击左侧字母标记${multi ? '全部' : '唯一'}正确答案；右侧可填该项的辨析（用于生成「错误点」）。</p>
        <div id="optList" style="display:flex;flex-direction:column;gap:7px">
          ${ed.options.map((o, i) => `
            <div class="opt-editor ${ed.correct.has(i) ? 'is-correct' : ''}" data-optrow="${i}">
              <button type="button" class="opt-editor__pick" data-pick="${i}" aria-label="标记第 ${i + 1} 项为正确答案">${LETTERS[i]}</button>
              <div class="opt-editor__body">
                <input class="input" data-opttext="${i}" value="${esc(o.text)}" placeholder="选项内容">
                <input class="input input--note" data-optnote="${i}" value="${esc(o.note)}" placeholder="这一项错在哪 / 对在哪（选填）">
              </div>
              ${ed.options.length > 2 ? `<button type="button" class="opt-editor__del" data-delopt="${i}" aria-label="删除选项">✕</button>` : ''}
            </div>`).join('')}
        </div>
        <div style="margin-top:8px">
          ${ed.options.length < 6 ? '<button class="btn btn--ghost btn--sm" type="button" id="addOpt">＋ 添加选项</button>' : ''}
        </div>
      </div>`;
    return;
  }

  if (ed.type === 'truefalse') {
    wrap.innerHTML = `
      <div class="field">
        <span class="field__label">正确答案</span>
        <div class="segmented" id="tfSeg">
          <button type="button" data-tf="true" class="${ed.tf ? 'is-active' : ''}">正确</button>
          <button type="button" data-tf="false" class="${!ed.tf ? 'is-active' : ''}">错误</button>
        </div>
      </div>`;
    return;
  }

  if (ed.type === 'fill') {
    wrap.innerHTML = `
      <div class="field">
        <label class="field__label" for="qFill">可接受答案 <span style="color:var(--danger)">*</span></label>
        <textarea class="textarea" id="qFill" rows="3" placeholder="每行一个答案，任一命中即算对：&#10;53&#10;端口 53">${esc(ed.fillText)}</textarea>
        <p class="field__hint">判定会忽略空格、标点与全半角差异。</p>
      </div>`;
    return;
  }

  wrap.innerHTML = `
    <div class="field">
      <label class="field__label" for="qShortAnswer">参考答案 <span style="color:var(--danger)">*</span></label>
      <textarea class="textarea" id="qShortAnswer" rows="4" placeholder="完整的参考答案表述">${esc(ed.shortAnswer)}</textarea>
    </div>
    <div class="field">
      <label class="field__label" for="qKeyPoints">采分点（每行一个，选填）</label>
      <textarea class="textarea" id="qKeyPoints" rows="3" placeholder="客户端发送 SYN&#10;服务端回复 SYN+ACK">${esc(ed.keyPoints)}</textarea>
      <p class="field__hint">没有 AI 阅卷时会按采分点覆盖率给分。</p>
    </div>`;
}

function bindEditorInputs(e) {
  const t = e.target;
  if (t.dataset.opttext !== undefined) S.editor.options[Number(t.dataset.opttext)].text = t.value;
  else if (t.dataset.optnote !== undefined) S.editor.options[Number(t.dataset.optnote)].note = t.value;
  else if (t.id === 'qStem') S.editor.stem = t.value;
  else if (t.id === 'qExplanation') S.editor.explanation = t.value;
  else if (t.id === 'qErrorTip') S.editor.errorTip = t.value;
  else if (t.id === 'qKnowledge') S.editor.knowledgePoint = t.value;
  else if (t.id === 'qTags') S.editor.tags = t.value;
  else if (t.id === 'qFill') S.editor.fillText = t.value;
  else if (t.id === 'qShortAnswer') S.editor.shortAnswer = t.value;
  else if (t.id === 'qKeyPoints') S.editor.keyPoints = t.value;
  else if (t.id === 'qDifficulty') S.editor.difficulty = t.value;
}

function buildQuestionPayload() {
  const ed = S.editor;
  const payload = {
    type: ed.type,
    stem: ed.stem.trim(),
    explanation: ed.explanation.trim(),
    errorTip: ed.errorTip.trim(),
    knowledgePoint: ed.knowledgePoint.trim(),
    difficulty: ed.difficulty,
    tags: ed.tags.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 8),
  };

  if (ed.type === 'single' || ed.type === 'multiple') {
    const filled = ed.options.map((o, i) => ({ ...o, i })).filter((o) => o.text.trim());
    payload.options = filled.map((o) => o.text.trim());
    payload.optionNotes = filled.map((o) => o.note.trim());
    payload.answer = [...ed.correct].filter((i) => filled.some((o) => o.i === i)).sort((a, b) => a - b);
    if (payload.options.length < 2) throw new Error('至少需要 2 个非空选项。');
    if (!payload.answer.length) throw new Error('请点击字母标记正确答案。');
    if (ed.type === 'single' && payload.answer.length !== 1) throw new Error('单选题只能有 1 个正确答案。');
  } else if (ed.type === 'truefalse') {
    payload.answer = ed.tf;
  } else if (ed.type === 'fill') {
    const answers = ed.fillText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!answers.length) throw new Error('请至少填写一个可接受答案。');
    payload.answer = answers;
  } else {
    if (!ed.shortAnswer.trim() && !ed.keyPoints.trim()) throw new Error('请填写参考答案或采分点。');
    payload.answer = ed.shortAnswer.trim();
    payload.keyPoints = ed.keyPoints.split('\n').map((s) => s.trim()).filter(Boolean);
  }
  return payload;
}

async function saveQuestion() {
  const errBox = $('qSaveErr');
  const stemErr = $('qStemErr');
  errBox.hidden = true;
  stemErr.hidden = true;

  if ($('qStem').value.trim().length < 4) {
    stemErr.textContent = '题干至少需要 4 个字。';
    stemErr.hidden = false;
    $('qStem').focus();
    return;
  }

  let payload;
  try {
    payload = buildQuestionPayload();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.hidden = false;
    return;
  }

  const btn = $('qSave');
  btn.disabled = true;
  try {
    if (S.editor.id) {
      await api(`/api/questions/${encodeURIComponent(S.editor.id)}`, { method: 'PATCH', body: payload });
      toast('题目已保存', 'ok');
    } else {
      await api(`/api/banks/${encodeURIComponent(S.bank.id)}/questions`, { method: 'POST', body: payload });
      toast('题目已添加', 'ok');
    }
    closeModal();
    await refreshData();
    await loadQuestions();
  } catch (err) {
    errBox.textContent = errorText(err);
    errBox.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

/* ============================================================
   导入（上传文档 / 粘贴文本 / JSON）
   ============================================================ */

const IMPORT_ACCEPT = '.docx,.txt,.md,.markdown,.text';
const IMPORT_MAX_BYTES = 3 * 1024 * 1024;

function openImport() {
  S.importState = { format: 'file', items: [], text: '', filename: '', extracted: null };
  openModal({
    title: '导入题目',
    body: `
      <div class="segmented import-tabs" id="importTabs">
        <button type="button" data-format="file" class="is-active">上传文档</button>
        <button type="button" data-format="text">粘贴文本</button>
        <button type="button" data-format="json">JSON</button>
      </div>
      <div id="importBody">${importBody('file')}</div>
      <div id="importPreview"></div>`,
    foot: `
      <button class="btn btn--ghost" type="button" data-close>取消</button>
      <button class="btn btn--soft" type="button" id="importParse">重新解析</button>
      <button class="btn btn--primary" type="button" id="importCommit" disabled>确认导入</button>`,
    onMount: () => {
      $('importTabs').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-format]');
        if (!btn) return;
        S.importState.format = btn.dataset.format;
        S.importState.items = [];
        $('importTabs').querySelectorAll('button').forEach((b) => b.classList.toggle('is-active', b === btn));
        $('importBody').innerHTML = importBody(btn.dataset.format);
        $('importPreview').innerHTML = '';
        $('importCommit').disabled = true;
        bindImportBody();
      });
      $('importParse').addEventListener('click', () => doImportPreview());
      $('importCommit').addEventListener('click', doImportCommit);
      bindImportBody();
      bindImportPreview();
    },
  });
}

function importBody(format) {
  if (format === 'file') {
    return `
      <div class="upload-zone" id="uploadZone" tabindex="0" role="button" aria-label="选择或拖入文件">
        <svg class="upload-zone__icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>
        </svg>
        <p class="upload-zone__title">点击选择文件，或把文件拖到这里</p>
        <p class="upload-zone__hint">支持 Word（.docx）、纯文本（.txt / .md），单个文件不超过 3 MB</p>
        <input type="file" id="uploadInput" accept="${IMPORT_ACCEPT}" hidden>
      </div>
      <div id="uploadStatus" class="upload-status" hidden></div>
      <button class="btn btn--ghost btn--sm import-text-toggle" type="button" id="toggleImportText" hidden>
        查看 / 编辑提取到的文本
      </button>
      <div class="field" id="importTextField" hidden>
        <label class="field__label" for="importText">提取到的文本 <span class="tiny">（改完点「重新解析」）</span></label>
        <textarea class="textarea" id="importText" rows="8" spellcheck="false"></textarea>
      </div>`;
  }
  if (format === 'json') {
    return `<div class="field">
      <label class="field__label" for="importFile">选择 JSON 文件</label>
      <input class="input" id="importFile" type="file" accept=".json,application/json">
      <p class="field__hint">支持本应用导出的格式，也支持 {questions:[...]} 或题目数组。</p>
    </div>
    <div class="field">
      <label class="field__label" for="importText">或者直接粘贴 JSON</label>
      <textarea class="textarea" id="importText" rows="5" placeholder='[{"type":"single","stem":"…","options":["A","B"],"answer":[0]}]'></textarea>
    </div>`;
  }
  return `<div class="field">
    <label class="field__label" for="importText">粘贴题目文本</label>
    <textarea class="textarea" id="importText" rows="9" placeholder="1. 中国的首都是哪里？
A. 上海
B. 北京
C. 广州
D. 深圳
答案：B
解析：北京是首都。

2. 水在标准大气压下的沸点是 100 摄氏度。
答案：对"></textarea>
    <p class="field__hint">编号写 1. / 1、/ (1) / 第1题 / 一、 都行；答案支持「B」「AC」「对」「√」。可加「解析：」「知识点：」「难度：」「标签：」。</p>
  </div>`;
}

/* ---------------------------- 文件上传 ---------------------------- */

function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function setUploadStatus(kind, html) {
  const box = $('uploadStatus');
  if (!box) return;
  box.hidden = false;
  box.dataset.tone = kind;
  box.innerHTML = html;
}

function bindImportBody() {
  const zone = $('uploadZone');
  if (!zone) return;

  zone.addEventListener('click', () => $('uploadInput').click());
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      $('uploadInput').click();
    }
  });
  $('uploadInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImportFile(file);
  });

  // 拖拽
  ['dragenter', 'dragover'].forEach((evt) =>
    zone.addEventListener(evt, (e) => {
      e.preventDefault();
      zone.classList.add('is-drag');
    }),
  );
  ['dragleave', 'drop'].forEach((evt) =>
    zone.addEventListener(evt, (e) => {
      e.preventDefault();
      zone.classList.remove('is-drag');
    }),
  );
  zone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImportFile(file);
  });

  const toggle = $('toggleImportText');
  if (toggle) {
    toggle.addEventListener('click', () => {
      const field = $('importTextField');
      field.hidden = !field.hidden;
      toggle.textContent = field.hidden ? '查看 / 编辑提取到的文本' : '收起提取到的文本';
      if (!field.hidden) $('importText')?.focus();
    });
  }
}

async function handleImportFile(file) {
  const name = file.name || '未命名';
  const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();

  if (!IMPORT_ACCEPT.split(',').includes(ext)) {
    if (ext === '.pdf') {
      setUploadStatus(
        'error',
        `<b>暂不支持 PDF</b><p>PDF 里的文字常带排版编码，自动提取容易得到错位内容。</p>
         <p class="tiny">用 Word 打开后「另存为 .docx」，或直接复制文字粘贴到「粘贴文本」，结果更准。</p>`,
      );
    } else if (ext === '.doc') {
      setUploadStatus('error', `<b>不支持旧版 .doc</b><p>在 Word 里「另存为」.docx 后再上传。</p>`);
    } else {
      setUploadStatus('error', `<b>不支持的文件类型</b><p>目前能读 .docx、.txt、.md，你选的是 ${esc(ext || '无后缀文件')}。</p>`);
    }
    return;
  }

  if (file.size === 0) {
    setUploadStatus('error', `<b>文件是空的</b><p>「${esc(name)}」里没有任何内容，换一个文件试试。</p>`);
    return;
  }

  if (file.size > IMPORT_MAX_BYTES) {
    setUploadStatus(
      'error',
      `<b>文件太大</b><p>${(file.size / 1024 / 1024).toFixed(1)} MB，超过 3 MB 上限，请拆分后再导入。</p>`,
    );
    return;
  }

  setUploadStatus('loading', `<span class="spinner spinner--sm"></span> 正在读取 ${esc(name)}…`);
  $('importCommit').disabled = true;
  $('importPreview').innerHTML = '';

  try {
    const buffer = await file.arrayBuffer();
    const res = await api('/api/import/extract', {
      method: 'POST',
      timeout: 60000,
      body: { filename: name, content: bufferToBase64(buffer) },
    });

    S.importState.filename = name;
    S.importState.text = res.text;
    S.importState.extracted = res;

    const field = $('importTextField');
    $('importText').value = res.text;
    // 识别到题目就收起原文，把空间让给预览；一条都没识别出来则展开让用户改
    field.hidden = res.detected > 0;
    const toggle = $('toggleImportText');
    if (toggle) {
      toggle.hidden = false;
      toggle.textContent = res.detected > 0 ? '查看 / 编辑提取到的文本' : '收起提取到的文本';
    }

    const kindText = res.kind === 'docx' ? 'Word 文档' : '纯文本';
    setUploadStatus(
      res.detected > 0 ? 'ok' : 'warn',
      `<b>已读取 ${esc(name)}</b>（${kindText}，${res.chars} 字）` +
        (res.detected > 0
          ? `<p>初步识别到 <b>${res.detected}</b> 道题，下面是解析结果，可逐条修正。</p>`
          : `<p>没有识别出题目。检查一下文本里是否包含题干、选项和答案，或直接在下方文本里手工调整后点「重新解析」。</p>`),
    );

    if (res.detected > 0) await doImportPreview();
  } catch (err) {
    setUploadStatus('error', `<b>读取失败</b><p>${esc(errorText(err))}</p>`);
  }
}

/* ---------------------------- 解析与预览 ---------------------------- */

async function readImportPayload() {
  if (S.importState.format === 'json') {
    const fileInput = $('importFile');
    if (fileInput?.files?.[0]) return await fileInput.files[0].text();
    const text = $('importText')?.value.trim();
    if (!text) throw new Error('请选择 JSON 文件或粘贴 JSON 内容。');
    return text;
  }
  const text = $('importText')?.value.trim();
  if (!text) throw new Error('请先选择文件或粘贴题目文本。');
  return text;
}

async function doImportPreview() {
  const btn = $('importParse');
  btn.disabled = true;
  try {
    const payload = await readImportPayload();
    const format = S.importState.format === 'json' ? 'json' : 'text';
    const res = await api(`/api/banks/${encodeURIComponent(S.bank.id)}/import`, {
      method: 'POST',
      body: { format, mode: 'preview', payload },
    });

    S.importState.items = (res.items || []).map((q) => ({ ...q }));
    S.importState.previewMeta = res;
    paintImportPreview();
  } catch (err) {
    $('importPreview').innerHTML = `<div class="import-error"><b>解析失败</b><p>${esc(errorText(err))}</p></div>`;
    $('importCommit').disabled = true;
  } finally {
    btn.disabled = false;
  }
}

/** 本地粗校验：只用来即时提示，最终以后端校验为准 */
function itemProblems(item) {
  const out = [];
  if (!String(item.stem || '').trim()) out.push('题干为空');
  if (item.type === 'single' || item.type === 'multiple') {
    const opts = (item.options || []).filter((o) => String(o).trim());
    if (opts.length < 2) out.push('选项少于 2 个');
    if (!Array.isArray(item.answer) || !item.answer.length) out.push('没有答案');
  } else if (item.type === 'truefalse') {
    if (typeof item.answer !== 'boolean') out.push('答案需要是对/错');
  } else if (item.type === 'fill') {
    if (!Array.isArray(item.answer) || !item.answer.length) out.push('没有答案');
  } else if (!String(item.answer || '').trim()) {
    out.push('没有答案');
  }
  return out;
}

function paintImportPreview() {
  const items = S.importState.items || [];
  const box = $('importPreview');

  if (!items.length) {
    box.innerHTML = `<div class="import-error"><b>没有解析出题目</b>
      <p>可能的原因：整段文字没有分行、题干和选项挤在一行、或者文件里只有标题。</p>
      <p class="tiny">回到上面的文本框，确认每题至少包含「题干」和「答案」，每题之间留一个空行，再点「重新解析」。</p></div>`;
    $('importCommit').disabled = true;
    return;
  }

  const bad = items.filter((it) => itemProblems(it).length).length;
  box.innerHTML = `
    <div class="import-summary">
      <span>共 <b>${items.length}</b> 条</span>
      <span class="${bad ? 'import-summary--warn' : 'import-summary--ok'}">
        ${bad ? `${bad} 条需要处理` : '全部可以导入'}
      </span>
      <span class="spacer"></span>
      <button class="btn btn--ghost btn--sm" type="button" data-iprev="expandAll">全部展开</button>
    </div>
    <div class="iprev-list">
      ${items.map((it, i) => iprevRow(it, i)).join('')}
    </div>`;

  $('importCommit').disabled = items.length === 0;
  box.querySelector('.import-summary')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-iprev="expandAll"]')) {
      box.querySelectorAll('.iprev').forEach((n) => n.classList.toggle('is-open'));
    }
  });
}

function answerToText(item) {
  if (item.type === 'single' || item.type === 'multiple') {
    return (item.answer || []).map((i) => LETTERS[i]).join('');
  }
  if (item.type === 'truefalse') return item.answer === true ? '对' : item.answer === false ? '错' : '';
  if (Array.isArray(item.answer)) return item.answer.join(' / ');
  return String(item.answer ?? '');
}

function iprevRow(item, idx) {
  const problems = itemProblems(item);
  const opts = item.options || [];
  return `
  <div class="iprev ${problems.length ? 'has-problem' : ''}" data-idx="${idx}">
    <div class="iprev__head" data-iprev="toggle">
      <span class="iprev__no">${idx + 1}</span>
      <span class="tag">${TYPE[item.type]?.label || item.type || '未知'}</span>
      <span class="iprev__stem">${esc(item.stem || '（空题干）')}</span>
      <span class="iprev__state ${problems.length ? 'is-bad' : 'is-ok'}">${problems.length ? '!' : '✓'}</span>
      <button class="btn btn--ghost btn--sm" type="button" data-iprev="remove" title="不移入这条">移除</button>
    </div>
    ${problems.length ? `<div class="iprev__problem">${esc(problems.join('；'))}</div>` : ''}
    <div class="iprev__body">
      <div class="field">
        <label class="field__label">题型</label>
        <select class="select" data-field="type">
          ${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${item.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label class="field__label">题干</label>
        <textarea class="textarea" rows="2" data-field="stem">${esc(item.stem || '')}</textarea>
      </div>
      <div class="field" data-opts>
        <label class="field__label">选项 <span class="tiny">（一行一个，留空的行会被忽略）</span></label>
        ${[0, 1, 2, 3, 4, 5]
          .map(
            (i) => `<div class="iprev__optrow">
              <span class="iprev__optkey">${LETTERS[i]}</span>
              <input class="input" data-opt="${i}" value="${esc(opts[i] || '')}" placeholder="选项内容">
            </div>`,
          )
          .join('')}
      </div>
      <div class="field">
        <label class="field__label">答案 <span class="tiny">（选择题填字母，如 B 或 ABD；判断题填对/错）</span></label>
        <input class="input" data-field="answer" value="${esc(answerToText(item))}">
      </div>
      <div class="field">
        <label class="field__label">解析</label>
        <textarea class="textarea" rows="2" data-field="explanation">${esc(item.explanation || '')}</textarea>
      </div>
    </div>
  </div>`;
}

/** 把编辑区里的值写回 items */
function readItemEditor(node, idx) {
  const item = S.importState.items[idx];
  if (!item) return;

  const type = node.querySelector('[data-field="type"]').value;
  const stem = node.querySelector('[data-field="stem"]').value.trim();
  const answerRaw = node.querySelector('[data-field="answer"]').value.trim();
  const explanation = node.querySelector('[data-field="explanation"]').value.trim();
  const opts = [...node.querySelectorAll('[data-opt]')].map((i) => i.value.trim()).filter(Boolean);

  item.type = type;
  item.stem = stem;
  item.explanation = explanation;
  item.options = type === 'single' || type === 'multiple' ? opts : [];

  if (type === 'single' || type === 'multiple') {
    item.answer = [...new Set(answerRaw.toUpperCase().replace(/[^A-F]/g, '').split(''))]
      .map((l) => LETTERS.indexOf(l))
      .filter((i) => i >= 0 && i < opts.length)
      .sort((a, b) => a - b);
  } else if (type === 'truefalse') {
    item.answer = /^(对|正确|是|√|true|t)$/i.test(answerRaw) ? true : /^(错|错误|否|×|false|f)$/i.test(answerRaw) ? false : answerRaw;
  } else if (type === 'fill') {
    item.answer = answerRaw.split(/\s*[/／、,，]\s*/).filter(Boolean);
  } else {
    item.answer = answerRaw;
  }
}

function bindImportPreview() {
  const box = $('importPreview');
  if (!box) return;

  box.addEventListener('click', (e) => {
    const row = e.target.closest('.iprev');
    if (!row) return;
    const idx = Number(row.dataset.idx);

    if (e.target.closest('[data-iprev="remove"]')) {
      e.stopPropagation();
      S.importState.items.splice(idx, 1);
      paintImportPreview();
      return;
    }
    if (e.target.closest('.iprev__head')) {
      if (e.target.closest('button')) return;
      row.classList.toggle('is-open');
    }
  });

  // 输入即写回，标题行与状态实时同步（不整行重绘，避免输入框失焦）
  box.addEventListener('input', (e) => {
    const row = e.target.closest('.iprev');
    if (!row) return;
    const idx = Number(row.dataset.idx);
    readItemEditor(row, idx);
    syncItemHead(row, S.importState.items[idx]);
  });

  box.addEventListener('change', (e) => {
    const row = e.target.closest('.iprev');
    if (!row) return;
    const idx = Number(row.dataset.idx);
    readItemEditor(row, idx);

    // 题型变了：选项区、答案含义都不一样，整行重绘
    if (e.target.dataset.field === 'type') {
      const it = S.importState.items[idx];
      const wasOpen = row.classList.contains('is-open');
      const html = iprevRow(it, idx);
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      row.replaceWith(tmp.firstElementChild);
      if (wasOpen) box.querySelector(`.iprev[data-idx="${idx}"]`)?.classList.add('is-open');
      return;
    }
    syncItemHead(row, S.importState.items[idx]);
  });
}

/** 只更新标题行与状态点，不动输入框 */
function syncItemHead(row, item) {
  if (!row || !item) return;
  const stemEl = row.querySelector('.iprev__stem');
  if (stemEl) stemEl.textContent = item.stem || '（空题干）';

  const problems = itemProblems(item);
  const stateEl = row.querySelector('.iprev__state');
  if (stateEl) {
    stateEl.textContent = problems.length ? '!' : '✓';
    stateEl.className = `iprev__state ${problems.length ? 'is-bad' : 'is-ok'}`;
  }
  row.classList.toggle('has-problem', problems.length > 0);

  let tip = row.querySelector('.iprev__problem');
  if (problems.length) {
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'iprev__problem';
      row.querySelector('.iprev__head').after(tip);
    }
    tip.textContent = problems.join('；');
  } else if (tip) {
    tip.remove();
  }
}

/* ---------------------------- 提交 ---------------------------- */

async function doImportCommit() {
  const items = S.importState.items || [];
  if (!items.length) return;

  const btn = $('importCommit');
  btn.disabled = true;
  btn.textContent = '导入中…';

  try {
    // 统一走 JSON 提交：用户在前面改过的内容会原样写入，不会被二次解析覆盖
    const res = await api(`/api/banks/${encodeURIComponent(S.bank.id)}/import`, {
      method: 'POST',
      body: {
        format: 'json',
        mode: 'commit',
        payload: { questions: items.map(({ index, ...rest }) => rest) },
      },
    });

    const skipped = res.invalid || 0;
    if (res.inserted) {
      toast(`已导入 ${res.inserted} 道题${skipped ? `，跳过 ${skipped} 条` : ''}`, skipped ? 'info' : 'ok', 4200);
    } else {
      toast(`没有导入成功，${skipped} 条都未通过校验`, 'error', 5000);
    }
    closeModal();
    await refreshData();
    await loadQuestions();
  } catch (err) {
    toast(errorText(err), 'error', 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = '确认导入';
  }
}

/* ============================================================
   AI 生成到题库
   ============================================================ */

function openBankGenerate() {
  const provider = activeProvider();
  const hosted = hostedReady();
  const ready = Boolean(provider && provider.ready) || hosted;

  openModal({
    title: 'AI 生成题目到本题库',
    body: `
      <div class="field">
        <label class="field__label" for="genTopic">出题主题 <span style="color:var(--danger)">*</span></label>
        <input class="input" id="genTopic" maxlength="100" placeholder="例如：TCP 拥塞控制">
      </div>
      <div class="field">
        <span class="field__label">题型</span>
        <div class="type-grid">
          ${Object.entries(TYPE).map(([k, v], i) => `<label class="type-chip"><input type="checkbox" name="genType" value="${k}" ${i === 0 ? 'checked' : ''}><span>${v.label}</span></label>`).join('')}
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field__label" for="genCount">数量</label>
          <input class="input" id="genCount" type="number" min="1" max="20" value="5" inputmode="numeric">
        </div>
        <div class="field">
          <label class="field__label" for="genDifficulty">难度</label>
          <select class="select" id="genDifficulty">
            ${Object.entries(DIFFICULTY).map(([k, v]) => `<option value="${k}" ${k === 'medium' ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="genExtra">其他要求（选填）</label>
        <textarea class="textarea" id="genExtra" rows="2" maxlength="600"></textarea>
      </div>
      ${ready
        ? `<p class="field__hint">使用模型：${
            provider && provider.ready ? `${esc(provider.name)} · ${esc(provider.model)}` : '托管模型（免 Key）'
          }</p>`
        : '<div class="ai-hint"><span>还没有可用模型，请先到「设置」配置。</span></div>'}
      <p class="field__error" id="genErr" hidden></p>`,
    foot: `
      <button class="btn btn--ghost" type="button" data-close>取消</button>
      <button class="btn btn--primary" type="button" id="genRun" ${ready ? '' : 'disabled'}>开始生成</button>`,
    onMount: () => {
      $('genRun').addEventListener('click', async () => {
        const btn = $('genRun');
        const errBox = $('genErr');
        const types = [...document.querySelectorAll('input[name="genType"]:checked')].map((i) => i.value);
        const topic = $('genTopic').value.trim();
        errBox.hidden = true;
        if (topic.length < 2) {
          errBox.textContent = '请填写出题主题（至少 2 个字）。';
          errBox.hidden = false;
          return;
        }
        if (!types.length) {
          errBox.textContent = '至少选择一种题型。';
          errBox.hidden = false;
          return;
        }
        btn.disabled = true;
        btn.textContent = '生成中…';
        try {
          const spec = {
            topic,
            types,
            count: Number($('genCount').value) || 5,
            difficulty: $('genDifficulty').value,
            extra: $('genExtra').value.trim(),
          };
          // 自己配了可用模型就走服务端（答案不出服务端），否则走免 Key 的托管模型
          const res =
            provider && provider.ready
              ? await api(`/api/banks/${encodeURIComponent(S.bank.id)}/generate`, {
                  method: 'POST',
                  timeout: AI_TIMEOUT,
                  body: spec,
                })
              : await hostedGenerate('bank', { bankId: S.bank.id, ...spec });
          toast(res.notice || `已写入 ${res.inserted} 道题`, res.inserted ? 'ok' : 'error', 4200);
          closeModal();
          await refreshData();
          await loadQuestions();
        } catch (err) {
          errBox.textContent = errorText(err);
          errBox.hidden = false;
        } finally {
          btn.disabled = false;
          btn.textContent = '开始生成';
        }
      });
    },
  });
}

/* ============================================================
   设置页
   ============================================================ */

function renderSettings() {
  const providers = S.data.providers || [];
  const o = S.data.overview || {};
  const db = o.db || {};

  const cards = providers.map((p) => {
    const last = p.lastTest;
    const lastTag = last
      ? `<span class="tag ${last.ok ? 'tag--ok' : 'tag--bad'}">${last.ok ? `测试通过 ${last.latencyMs}ms` : '测试失败'}</span>`
      : '';
    return `<article class="provider-card ${p.active ? 'is-active' : ''}">
      <div class="provider-card__head">
        <h3 class="provider-card__name">${esc(p.name)}</h3>
        ${p.active ? '<span class="tag tag--accent">当前使用</span>' : ''}
        <span class="tag">${p.kind === 'local' ? '本地部署' : p.kind === 'custom' ? '自定义' : '云端接口'}</span>
        ${p.ready ? '<span class="tag tag--ok">配置完整</span>' : '<span class="tag tag--bad">缺 API Key</span>'}
        ${lastTag}
      </div>
      <p class="provider-card__url">${esc(p.baseUrl)}<br>模型：${esc(p.model)}${p.hasKey ? ` · Key ${esc(p.keyHint)}` : p.keyOptional ? ' · 无需 Key' : ''}</p>
      ${last && !last.ok ? `<p class="tiny" style="color:var(--danger);margin-top:4px">${esc(last.message)}</p>` : ''}
      <div class="provider-card__foot">
        <button class="btn btn--ghost btn--sm" type="button" data-action="test-provider" data-id="${esc(p.id)}">测试连接</button>
        ${p.active ? '' : `<button class="btn btn--soft btn--sm" type="button" data-action="activate-provider" data-id="${esc(p.id)}">设为当前</button>`}
        <span class="spacer"></span>
        <button class="btn btn--ghost btn--sm" type="button" data-action="edit-provider" data-id="${esc(p.id)}">编辑</button>
        <button class="btn btn--ghost btn--sm" type="button" data-action="delete-provider" data-id="${esc(p.id)}">删除</button>
      </div>
    </article>`;
  }).join('');

  $('app').innerHTML = `
  <div class="page">
    <div class="page-head">
      <div>
        <p class="eyebrow">设置</p>
        <h1>模型接入</h1>
        <p class="page-head__sub">可接入云端 API，也可接本机部署的模型；随时在这里切换默认来源。</p>
      </div>
      <button class="btn btn--primary" type="button" data-action="new-provider">新增模型</button>
    </div>

    ${
      hostedReady()
        ? `<section class="section">
      <div class="section__head">
        <h2 class="section__title">托管模型 · 免 Key</h2>
      </div>
      <p class="section__sub" style="margin-bottom:10px">已接入 WorkBuddy 托管模型，不用填任何 Key 就能出题和批改。下面自建的模型如果「配置完整」并被设为当前，会优先使用它。</p>
      <div class="chips">
        <span class="tag tag--ok">当前生效</span>
        <span class="tag">来源：WorkBuddy 托管</span>
        <span class="tag">仅在发布后的网址可用</span>
      </div>
    </section>`
        : ''
    }

    <div class="provider-list">
      ${cards || `<div class="empty">
        <h3>还没有模型配置</h3>
        <p>本机装了 Ollama 的话，选「本地 Ollama」几秒就能用；也可以填任意 OpenAI 兼容接口。</p>
        <div class="empty__actions"><button class="btn btn--primary" type="button" data-action="new-provider">新增模型</button></div>
      </div>`}
    </div>

    <section class="section">
      <div class="section__head">
        <h2 class="section__title">访问口令</h2>
        <span class="tiny" id="passState">检查中…</span>
      </div>
      <p class="section__sub">给应用加一道门禁：设了口令后，打开站点要先输入口令才能用。适合发布到公网后防止陌生人改动数据和消耗模型额度。</p>
      <div class="inline-fields">
        <div class="field" id="passCurrentField" hidden>
          <label class="field__label" for="passCurrent">当前口令</label>
          <input class="input" id="passCurrent" type="password" autocomplete="current-password">
        </div>
        <div class="field">
          <label class="field__label" for="passNext">新口令 <span class="tiny">（留空并保存 = 清除口令）</span></label>
          <input class="input" id="passNext" type="text" placeholder="至少 4 个字符">
        </div>
      </div>
      <p class="field__error" id="passErr" hidden></p>
      <div class="chips" style="margin-top:8px">
        <button class="btn btn--soft btn--sm" type="button" data-action="save-passcode">保存</button>
        <button class="btn btn--ghost btn--sm" type="button" data-action="clear-passcode">清除口令</button>
      </div>
      <p class="tiny" style="margin-top:8px">首次设置只能在本机版（localhost）进行；网页版上修改需要先输入当前口令。</p>
    </section>

    <section class="section">
      <div class="section__head">
        <h2 class="section__title">手机访问</h2>
        <p class="section__sub">手机与这台电脑连同一个 WiFi，扫码即可打开；加到主屏幕后就像独立 App。</p>
      </div>
      <div id="lanBox" class="lan-box"><p class="tiny">正在获取局域网地址…</p></div>
    </section>

    <section class="section">
      <div class="section__head"><h2 class="section__title">数据与存储</h2></div>
      <dl class="info-grid">
        <div class="info-item"><dt>存储方式</dt><dd>本地 JSON 文件</dd></div>
        <div class="info-item"><dt>数据文件</dt><dd>${esc(db.file || 'data/db.json')}</dd></div>
        <div class="info-item"><dt>题库 / 题目</dt><dd>${o.bankCount || 0} 个 / ${o.questionCount || 0} 道</dd></div>
        <div class="info-item"><dt>练习记录</dt><dd>${o.attemptCount || 0} 条</dd></div>
      </dl>
      <p class="tiny" style="margin-top:10px">题目与题库保存在服务端 <code>${esc(db.file || 'data/db.json')}</code>；模型 API Key 只存服务端，接口不会返回明文。</p>
    </section>

    <section class="section">
      <div class="section__head"><h2 class="section__title">题型分布</h2></div>
      <div class="chips">
        ${(o.byType || []).map((t) => `<span class="tag">${esc(t.label)} ${t.total}</span>`).join('') || '<span class="tiny">还没有题目</span>'}
      </div>
    </section>
  </div>`;

  mountLanCard();

  api('/api/auth/status')
    .then((st) => {
      const stateEl = $('passState');
      if (stateEl) stateEl.textContent = st.required ? '已开启口令保护' : '未开启（任何人可访问）';
      const cur = $('passCurrentField');
      if (cur) cur.hidden = !st.required;
    })
    .catch(() => {
      const stateEl = $('passState');
      if (stateEl) stateEl.textContent = '状态未知';
    });
}

/** 手机同网段访问：二维码 + 地址，让手机不用手输 IP */
async function mountLanCard() {
  const box = $('lanBox');
  if (!box) return;
  try {
    const info = await api('/api/lan');
    const url = info.urls?.[0];
    if (!url) {
      box.innerHTML = '<p class="tiny">没有检测到局域网地址：这台电脑可能没连网络。连上 WiFi 后刷新本页即可。</p>';
      return;
    }
    const others = (info.hosts || []).slice(1);
    let qr = '';
    if (typeof qrcode === 'function') {
      const code = qrcode(0, 'M');
      code.addData(url);
      code.make();
      qr = code.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    }
    box.innerHTML = `
      <div class="lan-card">
        <div class="lan-card__qr">${qr || '<span class="tiny">二维码不可用</span>'}</div>
        <div class="lan-card__body">
          <p class="lan-card__url">${esc(url)}</p>
          ${others.length ? `<p class="tiny" style="margin:-4px 0 10px">扫不开就换这个：${others.map((h) => `${esc(h.url)}（${esc(h.iface)}）`).join('、')}</p>` : ''}
          <ol class="lan-card__steps">
            <li>确认手机和这台电脑连的是同一个 WiFi</li>
            <li>用手机相机扫码，或直接在浏览器里输入上面的地址</li>
            <li>在浏览器菜单里选择「添加到主屏幕」，之后从桌面图标直接打开</li>
          </ol>
          <p class="tiny">这里和电脑共用同一份题库数据；电脑上的程序关掉后手机就打不开了。</p>
        </div>
      </div>`;
  } catch {
    box.innerHTML = '<p class="tiny">获取局域网地址失败，可直接在手机浏览器输入电脑的 IP 加端口访问。</p>';
  }
}

function openProviderEditor(provider) {
  const presets = S.data.presets || {};
  const isEdit = Boolean(provider);
  const presetKey = provider?.preset || 'ollama';
  const preset = presets[presetKey] || {};

  const groups = new Map();
  for (const [k, v] of Object.entries(presets)) {
    const g = v.group || '其他';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push([k, v]);
  }
  const presetOptions = [...groups].map(([g, list]) => `
    <optgroup label="${esc(g)}">
      ${list.map(([k, v]) => `<option value="${esc(k)}" ${k === presetKey ? 'selected' : ''}>${esc(v.label || k)}</option>`).join('')}
    </optgroup>`).join('');

  openModal({
    title: isEdit ? '编辑模型配置' : '新增模型配置',
    body: `
      <div class="field">
        <label class="field__label" for="pvPreset">接入方式</label>
        <select class="select" id="pvPreset">${presetOptions}</select>
        <p class="field__hint" id="pvPresetNote">${esc(preset.note || '')}</p>
      </div>
      <div class="field">
        <label class="field__label" for="pvName">配置名称 <span style="color:var(--danger)">*</span></label>
        <input class="input" id="pvName" maxlength="40" value="${esc(provider?.name || preset.label || '')}" placeholder="例如：本机 Ollama / 公司网关">
      </div>
      <div class="field">
        <label class="field__label" for="pvBaseUrl">Base URL <span style="color:var(--danger)">*</span></label>
        <input class="input" id="pvBaseUrl" spellcheck="false" value="${esc(provider?.baseUrl || preset.baseUrl || '')}" placeholder="https://api.example.com/v1">
        <p class="field__hint">程序会自动补全 /chat/completions；本地模型一般填 http://localhost:11434/v1。</p>
      </div>
      <div class="field">
        <label class="field__label" for="pvModel">模型名称 <span style="color:var(--danger)">*</span></label>
        <input class="input" id="pvModel" spellcheck="false" value="${esc(provider?.model || preset.model || '')}" placeholder="qwen3:8b / glm-4-flash">
      </div>
      <div class="field">
        <label class="field__label" for="pvKey">API Key <span id="pvKeyHint" class="tiny" style="font-weight:400">${preset.keyOptional ? '（本地模型可留空）' : ''}</span></label>
        <input class="input" id="pvKey" type="password" spellcheck="false" autocomplete="off"
               placeholder="${provider?.hasKey ? `已保存 ${esc(provider.keyHint)}，留空表示不修改` : '粘贴 API Key'}">
        <p class="field__hint">Key 只保存在服务端 data/db.json，接口不会返回明文。</p>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field__label" for="pvTemp">温度</label>
          <input class="input" id="pvTemp" type="number" step="0.1" min="0" max="2" value="${provider?.temperature ?? 0.7}" inputmode="decimal">
        </div>
        <div class="field">
          <label class="field__label" for="pvTokens">最大输出 token</label>
          <input class="input" id="pvTokens" type="number" step="256" min="256" max="16000" value="${provider?.maxTokens ?? 4096}" inputmode="numeric">
        </div>
      </div>
      <p class="field__error" id="pvErr" hidden></p>`,
    foot: `
      <button class="btn btn--ghost" type="button" data-close>取消</button>
      <button class="btn btn--primary" type="button" id="pvSave">${isEdit ? '保存' : '添加'}</button>`,
    onMount: () => {
      $('pvPreset').addEventListener('change', (e) => {
        const p = presets[e.target.value] || {};
        $('pvPresetNote').textContent = p.note || '';
        $('pvKeyHint').textContent = p.keyOptional ? '（本地模型可留空）' : '';
        if (!isEdit) {
          $('pvName').value = p.label || '';
          $('pvBaseUrl').value = p.baseUrl || '';
          $('pvModel').value = p.model || '';
        }
      });

      $('pvSave').addEventListener('click', async () => {
        const errBox = $('pvErr');
        errBox.hidden = true;
        const body = {
          preset: $('pvPreset').value,
          name: $('pvName').value.trim(),
          baseUrl: $('pvBaseUrl').value.trim(),
          model: $('pvModel').value.trim(),
          temperature: Number($('pvTemp').value),
          maxTokens: Number($('pvTokens').value),
        };
        const key = $('pvKey').value.trim();
        if (key) body.apiKey = key;

        const btn = $('pvSave');
        btn.disabled = true;
        try {
          if (isEdit) {
            await api(`/api/providers/${encodeURIComponent(provider.id)}`, { method: 'PATCH', body });
            toast('配置已保存', 'ok');
          } else {
            await api('/api/providers', { method: 'POST', body });
            toast('模型已添加', 'ok');
          }
          closeModal();
          await refreshData();
          renderSettings();
        } catch (err) {
          errBox.textContent = err.fields ? Object.values(err.fields)[0] : errorText(err);
          errBox.hidden = false;
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}

/* ============================================================
   练习流程
   ============================================================ */

function isAnswered(q) {
  const v = S.practice?.answers?.[q.id];
  if (q.type === 'single') return typeof v === 'number';
  if (q.type === 'multiple') return Array.isArray(v) && v.length > 0;
  if (q.type === 'truefalse') return typeof v === 'boolean';
  return typeof v === 'string' && v.trim().length > 0;
}

async function startWrongPractice(count) {
  const btn = document.querySelector('[data-action="start-wrong"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '抽题中…';
  }
  try {
    const res = await api('/api/practice/start', {
      method: 'POST',
      body: { mode: 'wrongbook', count },
    });
    enterExam(res);
  } catch (err) {
    toast(errorText(err), 'error', 4200);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '开始错题重练';
    }
  }
}

async function savePasscode() {
  const errBox = $('passErr');
  errBox.hidden = true;
  const current = $('passCurrent')?.value ?? '';
  const next = $('passNext')?.value?.trim() ?? '';
  try {
    const res = await api('/api/config/passcode', { method: 'POST', body: { current, next } });
    toast(res.notice || '口令已更新', 'ok');
    refreshData();
    renderSettings();
  } catch (err) {
    errBox.textContent = errorText(err);
    errBox.hidden = false;
  }
}

async function clearPasscodeUi() {
  const errBox = $('passErr');
  errBox.hidden = true;
  const current = $('passCurrent')?.value ?? '';
  try {
    const res = await api('/api/config/passcode', { method: 'POST', body: { current, next: '' } });
    toast(res.notice || '口令已清除', 'ok');
    refreshData();
    renderSettings();
  } catch (err) {
    errBox.textContent = errorText(err);
    errBox.hidden = false;
  }
}

async function startBankPractice(bankId, count, shuffle) {
  try {
    const res = await api('/api/practice/start', {
      method: 'POST',
      body: { mode: 'bank', bankId, count, shuffle },
    });
    enterExam(res);
  } catch (err) {
    toast(errorText(err), 'error');
  }
}

async function startAiPractice() {
  const types = [...document.querySelectorAll('input[name="aiType"]:checked')].map((i) => i.value);
  const topic = $('aiTopic')?.value.trim() || '';
  if (topic.length < 2) {
    toast('请填写出题主题（至少 2 个字）', 'error');
    $('aiTopic')?.focus();
    return;
  }
  if (!types.length) {
    toast('至少选择一种题型', 'error');
    return;
  }

  const btn = document.querySelector('[data-action="start-ai"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '生成中，请稍候…';
  }

  try {
    const spec = {
      topic,
      types,
      count: Number($('aiCount').value) || 6,
      difficulty: $('aiDifficulty').value,
      extra: $('aiExtra').value.trim(),
    };
    const provider = activeProvider();
    const res =
      provider && provider.ready
        ? await api('/api/practice/start', { method: 'POST', timeout: AI_TIMEOUT, body: { mode: 'ai', ...spec } })
        : await hostedGenerate('practice', spec);
    if (!res.questions?.length) {
      toast(res.notice || '模型没有产出可用题目', 'error', 4200);
      return;
    }
    enterExam(res);
  } catch (err) {
    toast(errorText(err), 'error', 5000);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '生成并开始练习';
    }
  }
}

function enterExam(res) {
  S.practice = {
    sessionId: res.sessionId,
    title: res.title,
    source: res.source,
    notice: res.notice,
    questions: res.questions,
    meta: res.meta || {},
    answers: {},
  };
  S.result = null;
  setScreen('exam');
  paintExam();
  startTimer();
  saveProgress();
  history.pushState({ exam: true }, '', location.href);
  window.scrollTo(0, 0);
}

/** 从暂存恢复：题目、已答内容、用时都还在 */
function resumeExam(saved) {
  S.practice = {
    sessionId: saved.sessionId,
    title: saved.title,
    source: saved.source || 'bank',
    notice: saved.notice || '',
    questions: saved.questions,
    meta: saved.meta || {},
    answers: saved.answers || {},
  };
  S.result = null;
  setScreen('exam');
  paintExam();
  startTimer(saved.elapsed || 0);
  history.pushState({ exam: true }, '', location.href);
  window.scrollTo(0, 0);
}

function paintExam() {
  const p = S.practice;
  const chips = [];
  if (p.meta.provider) chips.push(`<span class="tag">${esc(p.meta.provider)}</span>`);
  (p.meta.typeLabels || []).forEach((t) => chips.push(`<span class="tag">${esc(t)}</span>`));
  chips.push(`<span class="tag">共 ${p.questions.length} 题</span>`);
  chips.push(`<span class="tag ${p.source === 'ai' ? 'tag--accent' : ''}">${p.source === 'ai' ? 'AI 生成' : '题库抽题'}</span>`);

  $('app').innerHTML = `
  <div class="screen">
    <div class="exam-head">
      <div class="exam-head__main">
        <button class="back-link" type="button" data-action="quit-exam">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>返回
        </button>
        <h1 class="exam-title">${esc(p.title)}</h1>
        <div class="chips">${chips.join('')}</div>
        <p class="kbd-hint"><kbd>1</kbd>-<kbd>6</kbd> 答题　<kbd>↑</kbd><kbd>↓</kbd> 换题　<kbd>Ctrl</kbd>+<kbd>Enter</kbd> 交卷</p>
        ${p.notice ? `<p class="tiny" style="color:var(--amber);margin-top:8px">${esc(p.notice)}</p>` : ''}
      </div>
      <div class="exam-head__stats">
        <div class="progress-block">
          <div class="progress-block__row"><span>已答</span><b><span id="ansCount">0</span> / ${p.questions.length}</b></div>
          <div class="progress"><i id="progressBar"></i></div>
        </div>
        <div class="timer" id="timer">00:00</div>
      </div>
    </div>

    <div class="exam-body">
      <div class="qlist" id="qlist">
        ${p.questions.map((q, i) => examCard(q, i)).join('')}
      </div>
      <aside class="exam-side">
        <div class="sheet">
          <p class="sheet__title">答题卡</p>
          <div class="sheet__grid" id="answerSheet">
            ${p.questions.map((q, i) => `<button type="button" class="sheet__cell" data-jump="${i}">${i + 1}</button>`).join('')}
          </div>
          <div class="sheet__legend">
            <span><i class="dot dot--done"></i>已答</span>
            <span><i class="dot"></i>未答</span>
          </div>
          <button class="btn btn--primary btn--block" type="button" data-action="submit-exam">提交并批改</button>
          <p class="tiny" style="text-align:center;margin-top:8px">提交后立即批改</p>
        </div>
      </aside>
    </div>

    <div class="exam-actions">
      <span class="exam-actions__info"><b id="mobileAnswered">0</b> / ${p.questions.length} 已答</span>
      <span style="flex:1"></span>
      <button class="btn btn--primary" type="button" data-action="submit-exam">提交并批改</button>
    </div>
  </div>`;
  updateProgress();
}

function examCard(q, i) {
  let body = '';
  if (q.type === 'single' || q.type === 'multiple') {
    const multi = q.type === 'multiple';
    body = `<div class="opts">${q.options.map((opt, oi) => `
      <label class="opt">
        <input type="${multi ? 'checkbox' : 'radio'}" name="q_${esc(q.id)}" value="${oi}">
        <span class="opt__key">${LETTERS[oi]}</span>
        <span class="opt__text">${esc(opt)}</span>
      </label>`).join('')}</div>`;
  } else if (q.type === 'truefalse') {
    body = `<div class="opts opts--tf">
      <label class="opt"><input type="radio" name="q_${esc(q.id)}" value="true"><span class="opt__key">对</span><span class="opt__text">该说法正确</span></label>
      <label class="opt"><input type="radio" name="q_${esc(q.id)}" value="false"><span class="opt__key">错</span><span class="opt__text">该说法错误</span></label>
    </div>`;
  } else if (q.type === 'fill') {
    body = '<div class="answer-line"><input type="text" data-text="' + esc(q.id) + '" placeholder="填写答案（关键词即可）" autocomplete="off"></div>';
  } else {
    body = `<div class="answer-line"><textarea data-text="${esc(q.id)}" rows="4" placeholder="用 2–4 句话作答，尽量覆盖关键要点…"></textarea></div>
      <div class="q-foot"><span>按采分点给分</span><span class="q-foot__len" data-len="${esc(q.id)}">0 字</span></div>`;
  }

  return `<article class="q-card" id="qc-${esc(q.id)}" data-qid="${esc(q.id)}">
    <div class="q-card__head">
      <span class="q-no">Q${pad2(i + 1)}</span>
      <span class="tag">${TYPE[q.type]?.label || q.type}</span>
      <span class="q-hint">${q.type === 'multiple' ? '可多选' : '未作答'}</span>
    </div>
    <p class="q-stem">${esc(q.stem)}</p>
    ${body}
  </article>`;
}

function updateProgress() {
  const p = S.practice;
  if (!p) return;
  const done = p.questions.filter(isAnswered).length;
  const pct = p.questions.length ? (done / p.questions.length) * 100 : 0;

  if ($('ansCount')) $('ansCount').textContent = String(done);
  if ($('mobileAnswered')) $('mobileAnswered').textContent = String(done);
  if ($('progressBar')) $('progressBar').style.width = `${pct}%`;
  saveProgress();

  p.questions.forEach((q, i) => {
    const ok = isAnswered(q);
    const card = document.getElementById(`qc-${q.id}`);
    if (card) {
      card.classList.toggle('is-answered', ok);
      const hint = card.querySelector('.q-hint');
      if (hint) {
        const v = p.answers[q.id];
        if (!ok) hint.textContent = q.type === 'multiple' ? '可多选' : '未作答';
        else hint.textContent = q.type === 'multiple' ? `已选 ${v.length} 项` : '已作答';
      }
    }
    const cell = document.querySelector(`.sheet__cell[data-jump="${i}"]`);
    if (cell) cell.classList.toggle('is-done', ok);
  });
}

function startTimer(fromSeconds = 0) {
  stopTimer();
  S.elapsed = fromSeconds;
  const base = Date.now() - fromSeconds * 1000;
  const t = $('timer');
  if (t) t.textContent = '00:00';
  S.timerId = setInterval(() => {
    S.elapsed = Math.floor((Date.now() - base) / 1000);
    const el = $('timer');
    if (el) el.textContent = fmtClock(S.elapsed);
  }, 1000);
}

function stopTimer() {
  if (S.timerId) clearInterval(S.timerId);
  S.timerId = null;
}

async function submitExam() {
  const p = S.practice;
  if (!p) return;
  const unanswered = p.questions.filter((q) => !isAnswered(q));

  const ok = await confirmAction({
    title: unanswered.length ? `还有 ${unanswered.length} 题没作答` : '提交并批改？',
    body: unanswered.length ? '未作答的题目会记为 0 分，提交后答案不可修改。' : '提交后立即批改，答案不可修改。',
    okText: unanswered.length ? '仍然提交' : '提交',
    danger: Boolean(unanswered.length),
  });
  if (!ok) return;

  stopTimer();
  document.querySelectorAll('[data-action="submit-exam"]').forEach((b) => {
    b.disabled = true;
    b.textContent = '批改中…';
  });

  try {
    const provider = activeProvider();
    const res =
      provider && provider.ready
        ? await api(`/api/practice/${encodeURIComponent(p.sessionId)}/submit`, {
            method: 'POST',
            timeout: AI_TIMEOUT,
            body: { answers: p.answers, timeSpent: S.elapsed },
          })
        : await hostedGrade(p.sessionId, p.answers, S.elapsed);
    S.result = res;
    clearProgress();
    setScreen('result');
    paintResult();
    window.scrollTo(0, 0);
    refreshData().catch(() => {});
  } catch (err) {
    toast(errorText(err), 'error', 5000);
    document.querySelectorAll('[data-action="submit-exam"]').forEach((b) => {
      b.disabled = false;
      b.textContent = '提交并批改';
    });
  }
}

/* ============================================================
   结果页
   ============================================================ */

const VERDICT = {
  correct: { label: '正确', icon: '<path d="m4 12.5 5 5L20 6.5"/>' },
  partial: { label: '部分正确', icon: '<path d="M12 7v6M12 16.5v.5"/>' },
  wrong: { label: '错误', icon: '<path d="M6 6l12 12M18 6 6 18"/>' },
  unanswered: { label: '未作答', icon: '<path d="M5 12h14"/>' },
};

function paintResult() {
  const r = S.result;
  const level = r.percent >= 85 ? 'high' : r.percent >= 60 ? 'mid' : 'low';
  const verdictText = level === 'high' ? '掌握得不错' : level === 'mid' ? '基本过关，还有漏洞' : '这部分还需要再练';
  const parts = [`共 ${r.total} 题，答对 ${r.correctCount}`];
  if (r.partialCount) parts.push(`${r.partialCount} 题部分正确`);
  if (r.wrongCount) parts.push(`${r.wrongCount} 题错误`);
  if (r.unanswered) parts.push(`${r.unanswered} 题未作答`);

  const stats = [{ label: '正确率', value: `${r.percent}%`, tone: r.percent >= 85 ? 'ok' : r.percent >= 60 ? 'warn' : 'bad' }];
  if (r.partialCount) stats.push({ label: '部分正确', value: String(r.partialCount), tone: 'warn' });
  const miss = r.wrongCount + r.unanswered;
  stats.push({ label: '答错 / 未答', value: String(miss), tone: miss ? 'bad' : 'ok' });
  const dur = fmtDuration(r.timeSpent);
  if (dur) stats.push({ label: '用时', value: dur, tone: '' });

  S.resultFilter = 'all';
  const wrongCount = r.graded.filter((g) => g.verdict !== 'correct').length;

  $('app').innerHTML = `
  <div class="screen">
    <div class="result-hero" data-level="${level}">
      <div class="score-ring">
        <svg viewBox="0 0 140 140" aria-hidden="true">
          <circle class="score-ring__track" cx="70" cy="70" r="60"></circle>
          <circle class="score-ring__value" cx="70" cy="70" r="60" id="scoreArc"></circle>
        </svg>
        <div class="score-ring__label"><b>${fmtScore(r.score)}</b><span>/ 100</span></div>
      </div>
      <div class="result-hero__text">
        <p class="eyebrow">批改结果</p>
        <h1>${verdictText}</h1>
        <p class="result-hero__sub">${esc(parts.join('，'))}。</p>
        <div class="result-stats">
          ${stats.map((s) => `<div class="stat ${s.tone ? `stat--${s.tone}` : ''}"><b>${esc(s.value)}</b><span>${esc(s.label)}</span></div>`).join('')}
        </div>
        ${r.gradingNotice ? `<p class="grading-note">${esc(r.gradingNotice)}</p>` : ''}
      </div>
      <div class="result-hero__actions">
        <button class="btn btn--primary" type="button" data-action="again">再练一次</button>
        <button class="btn btn--ghost" type="button" data-action="back-home">回到首页</button>
      </div>
    </div>

    <div class="result-toolbar">
      <div class="segmented" id="resultTabs">
        <button type="button" data-filter="all" class="is-active">全部 ${r.total}</button>
        <button type="button" data-filter="wrong">只看错题 ${wrongCount}</button>
      </div>
      <span class="tiny">每题 ${fmtScore(r.graded[0]?.weight || 0)} 分</span>
    </div>
    <div class="result-list" id="resultList"></div>
  </div>`;

  const arc = $('scoreArc');
  const c = 2 * Math.PI * 60;
  arc.style.strokeDasharray = String(c);
  arc.style.strokeDashoffset = String(c);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      arc.style.strokeDashoffset = String(c * (1 - Math.min(100, Math.max(0, r.score)) / 100));
    });
  });

  paintResultList();
}

function paintResultList() {
  const r = S.result;
  const filter = S.resultFilter || 'all';
  const list = filter === 'wrong' ? r.graded.filter((g) => g.verdict !== 'correct') : r.graded;

  $('resultList').innerHTML = list.length ? list.map(resultCard).join('') : '<div class="empty">全部答对，没有错题。</div>';
  document.querySelectorAll('#resultTabs button').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.filter === filter);
  });
}

function resultCard(item) {
  const v = VERDICT[item.verdict] || VERDICT.wrong;
  const isText = item.type === 'fill' || item.type === 'short';

  let compare = '';
  if (isText) {
    compare = `<div class="compare">
      <dl class="compare__box compare__box--mine ${item.verdict === 'correct' ? '' : 'is-bad'}">
        <dt>你的答案</dt><dd>${esc(item.userText || '未作答')}</dd>
      </dl>
      <dl class="compare__box compare__box--right">
        <dt>正确答案</dt><dd>${esc(item.correctText)}</dd>
      </dl>
    </div>`;
  } else {
    const correctSet = new Set(String(item.correctText || '').split('；').map((s) => s.trim()));
    const mineSet = new Set(String(item.userText || '').split('；').map((s) => s.trim()));
    compare = `<div class="rcard__opts">${(item.options || []).map((opt, i) => {
      const label = item.type === 'truefalse' ? '' : `${LETTERS[i]}. ${opt}`;
      const full = label || opt;
      const right = item.type === 'truefalse' ? item.correctText === opt : correctSet.has(full);
      const mine = item.type === 'truefalse' ? item.userText === opt : mineSet.has(full);
      const cls = [right ? 'ropt--right' : '', mine && !right ? 'ropt--mine' : ''].filter(Boolean).join(' ');
      const mark = right ? '正确答案' : mine ? '你的选择' : '';
      return `<div class="ropt ${cls}">
        ${label ? `<span class="ropt__key">${LETTERS[i]}</span>` : ''}
        <span>${esc(opt)}</span>
        ${mark ? `<span class="ropt__mark">${mark}</span>` : ''}
      </div>`;
    }).join('')}</div>`;
  }

  return `<article class="rcard" data-verdict="${item.verdict}">
    <div class="rcard__head">
      <span class="q-no">Q${pad2(item.index)}</span>
      <span class="tag">${esc(item.typeLabel)}</span>
      <span class="verdict verdict--${item.verdict}"><svg viewBox="0 0 24 24" aria-hidden="true">${v.icon}</svg>${v.label}</span>
      ${item.knowledgePoint ? `<span class="tag">${esc(item.knowledgePoint)}</span>` : ''}
      <span class="rcard__score"><b>${fmtScore(item.earned)}</b> / ${fmtScore(item.weight)} 分</span>
    </div>
    <p class="rcard__stem">${esc(item.stem)}</p>
    ${compare}
    ${item.verdict !== 'correct' && item.errorPoint ? `<div class="note note--error"><b>错误点</b><p>${esc(item.errorPoint)}</p></div>` : ''}
    ${item.comment ? `<div class="note note--ai"><b>点评</b><p>${esc(item.comment)}</p></div>` : ''}
    <div class="note note--explain"><b>解析</b><p>${esc(item.explanation)}${item.errorTip ? `<br><span class="note__tip">易错提醒：${esc(item.errorTip)}</span>` : ''}</p></div>
  </article>`;
}

/* ============================================================
   全局事件
   ============================================================ */

/* --------------------------- 答题页键盘操作 --------------------------- */

/** 视口中线附近的那道题，作为数字键的作用对象 */
function cardInView() {
  const cards = [...document.querySelectorAll('.q-card')];
  if (!cards.length) return null;
  const mid = window.innerHeight / 2;
  let best = cards[0];
  let bestD = Infinity;
  for (const c of cards) {
    const r = c.getBoundingClientRect();
    const d = Math.abs(r.top + r.height / 2 - mid);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

function focusCard(card) {
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => {
    const f = card.querySelector('input, textarea');
    if (f) f.focus({ preventScroll: true });
  }, 280);
}

function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (modal().open || $('confirm').open) return;

    // Ctrl/Cmd + Enter 交卷：输入框里也能用
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && S.screen === 'exam') {
      e.preventDefault();
      submitExam();
      return;
    }

    if (S.screen !== 'exam') return;
    // 正在输入时不抢按键
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;

    const card = cardInView();
    if (!card) return;

    // 1–6 选择当前题的选项；多选题则是切换
    if (/^[1-6]$/.test(e.key)) {
      const target = card.querySelectorAll('.opt input')[Number(e.key) - 1];
      if (target) {
        e.preventDefault();
        target.click();
      }
      return;
    }

    // ↑↓ / j k 上下题
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'j' || e.key === 'k') {
      const cards = [...document.querySelectorAll('.q-card')];
      const step = e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1;
      const next = cards[cards.indexOf(card) + step];
      if (next) {
        e.preventDefault();
        focusCard(next);
      }
    }
  });
}

function bindGlobal() {
  bindKeyboard();
  $('modalClose').addEventListener('click', closeModal);

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeModal();
  });

  document.addEventListener('input', (e) => {
    if (modal().open && S.editor) bindEditorInputs(e);
  });

  $('app').addEventListener('change', (e) => {
    const input = e.target;

    if (input.id === 'qType') {
      S.list.type = input.value;
      loadQuestions();
      return;
    }
    if (input.id === 'qDiff') {
      S.list.difficulty = input.value;
      loadQuestions();
      return;
    }

    if (!input.matches('input[type="radio"], input[type="checkbox"]')) return;

    if (input.name === 'pickBank') {
      S.pickedBankId = input.value;
      const bank = S.data.banks.find((b) => b.id === input.value);
      const countInput = $('bankCount');
      if (bank && countInput) {
        countInput.max = String(Math.max(1, bank.questionCount));
        countInput.value = String(Math.min(Math.max(1, bank.questionCount), Number(countInput.value) || 8));
      }
      return;
    }

    if (input.name.startsWith('q_')) {
      const card = input.closest('.q-card');
      if (!card) return;
      const qid = card.dataset.qid;
      const q = S.practice.questions.find((x) => x.id === qid);
      if (!q) return;
      if (q.type === 'multiple') {
        S.practice.answers[qid] = [...card.querySelectorAll('input:checked')]
          .map((i) => Number(i.value))
          .sort((a, b) => a - b);
      } else if (q.type === 'truefalse') {
        S.practice.answers[qid] = input.value === 'true';
      } else {
        S.practice.answers[qid] = Number(input.value);
      }
      updateProgress();
    }
  });

  $('app').addEventListener('input', (e) => {
    const t = e.target;

    if (t.id === 'qSearch') {
      clearTimeout(S.searchTimer);
      S.searchTimer = setTimeout(() => {
        S.list.q = t.value.trim();
        loadQuestions();
      }, 280);
      return;
    }

    if (t.dataset.text) {
      S.practice.answers[t.dataset.text] = t.value;
      const len = document.querySelector(`[data-len="${t.dataset.text}"]`);
      if (len) len.textContent = `${t.value.length} 字`;
      updateProgress();
    }
  });

  $('app').addEventListener('click', onAppClick);

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('#resultTabs button');
    if (!btn) return;
    S.resultFilter = btn.dataset.filter;
    paintResultList();
  });

  document.addEventListener('click', (e) => {
    const cell = e.target.closest('.sheet__cell[data-jump]');
    if (!cell) return;
    const i = Number(cell.dataset.jump);
    const q = S.practice?.questions?.[i];
    if (!q) return;
    const card = document.getElementById(`qc-${q.id}`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => {
      const f = card.querySelector('input, textarea');
      if (f) f.focus({ preventScroll: true });
    }, 280);
  });

  // 弹窗内：选项标记 / 增删 / 判断题切换（事件委托到 modalBody）
  $('modalBody').addEventListener('click', (e) => {
    const t = e.target;
    const pick = t.closest('[data-pick]');
    if (pick && S.editor) {
      const i = Number(pick.dataset.pick);
      if (S.editor.type === 'single') {
        S.editor.correct = new Set([i]);
      } else {
        if (S.editor.correct.has(i)) S.editor.correct.delete(i);
        else S.editor.correct.add(i);
      }
      paintTypeFields();
      return;
    }

    const del = t.closest('[data-delopt]');
    if (del && S.editor) {
      const i = Number(del.dataset.delopt);
      S.editor.options.splice(i, 1);
      const next = new Set();
      S.editor.correct.forEach((c) => {
        if (c < i) next.add(c);
        else if (c > i) next.add(c - 1);
      });
      S.editor.correct = next;
      paintTypeFields();
      return;
    }

    if (t.closest('#addOpt') && S.editor) {
      if (S.editor.options.length < 6) S.editor.options.push({ text: '', note: '' });
      paintTypeFields();
      return;
    }

    const tf = t.closest('[data-tf]');
    if (tf && S.editor) {
      S.editor.tf = tf.dataset.tf === 'true';
      paintTypeFields();
    }
  });

  window.addEventListener('popstate', () => {
    if (S.screen !== 'exam') return;
    confirmAction({
      title: '退出这次练习？',
      body: '当前作答不会保存，退出后需要重新开始。',
      okText: '退出',
    }).then((ok) => {
      if (ok) {
        stopTimer();
        S.practice = null;
        route();
      } else {
        history.pushState({ exam: true }, '', location.href);
      }
    });
  });

  window.addEventListener('beforeunload', (e) => {
    if (S.screen === 'exam' && S.practice && Object.keys(S.practice.answers).length) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

async function onAppClick(e) {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;

  switch (action) {
    case 'practice-tab': {
      e.preventDefault();
      S.practiceTab = target.dataset.tab;
      document.querySelectorAll('[data-action="practice-tab"]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.tab === S.practiceTab);
      });
      const pane = $('practicePane');
      if (pane) pane.innerHTML = practicePane(S.data.banks, activeProvider());
      break;
    }

    case 'new-bank':
      e.preventDefault();
      openBankEditor(null);
      break;

    case 'edit-bank':
      e.preventDefault();
      openBankEditor(S.bank);
      break;

    case 'delete-bank': {
      e.preventDefault();
      const bank = S.bank;
      if (!bank) return;
      const ok = await confirmAction({
        title: '删除题库？',
        body: `「${bank.name}」及其 ${S.list.total} 道题目、相关练习记录都会被永久删除，无法恢复。`,
        okText: '删除题库',
      });
      if (!ok) return;
      try {
        await api(`/api/banks/${encodeURIComponent(bank.id)}`, { method: 'DELETE' });
        toast('题库已删除', 'ok');
        S.bank = null;
        await refreshData();
        location.hash = '#/banks';
        route();
      } catch (err) {
        toast(errorText(err), 'error');
      }
      break;
    }

    case 'practice-bank': {
      e.preventDefault();
      const bank = S.data.banks.find((b) => b.id === id);
      if (!bank?.questionCount) return;
      startBankPractice(bank.id, Math.min(bank.questionCount, S.data.config.defaultCount || 8), true);
      break;
    }

    case 'practice-here':
      e.preventDefault();
      if (!S.bank) return;
      startBankPractice(S.bank.id, Math.min(S.list.total || 1, S.data.config.defaultCount || 8), true);
      break;

    case 'start-wrong': {
      e.preventDefault();
      startWrongPractice(Number($('wrongCount')?.value) || 10);
      break;
    }

    case 'resume-progress': {
      e.preventDefault();
      const saved = loadProgress();
      if (!saved) {
        toast('没有可恢复的练习了', 'info');
        renderPractice();
        break;
      }
      resumeExam(saved);
      break;
    }

    case 'discard-progress': {
      e.preventDefault();
      clearProgress();
      renderPractice();
      toast('已放弃暂存的练习', 'info');
      break;
    }

    case 'save-passcode': {
      e.preventDefault();
      savePasscode();
      break;
    }

    case 'clear-passcode': {
      e.preventDefault();
      clearPasscodeUi();
      break;
    }

    case 'start-bank': {
      e.preventDefault();
      if (!S.pickedBankId) {
        toast('请先选择一个题库', 'error');
        return;
      }
      startBankPractice(S.pickedBankId, Number($('bankCount')?.value) || 8, $('shuffle')?.checked ?? true);
      break;
    }

    case 'start-ai':
      e.preventDefault();
      startAiPractice();
      break;

    case 'new-question':
      e.preventDefault();
      openQuestionEditor(null);
      break;

    case 'edit-question': {
      e.preventDefault();
      if (e.target.closest('[data-action="delete-question"]')) return;
      try {
        const { question } = await api(`/api/questions/${encodeURIComponent(id)}`);
        openQuestionEditor(question);
      } catch (err) {
        toast(errorText(err), 'error');
      }
      break;
    }

    case 'delete-question': {
      e.preventDefault();
      e.stopPropagation();
      const ok = await confirmAction({ title: '删除这道题？', body: '删除后无法恢复。', okText: '删除' });
      if (!ok) return;
      try {
        await api(`/api/questions/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('题目已删除', 'ok');
        await refreshData();
        await loadQuestions();
      } catch (err) {
        toast(errorText(err), 'error');
      }
      break;
    }

    case 'load-more':
      e.preventDefault();
      loadQuestions({ append: true });
      break;

    case 'clear-filter':
      e.preventDefault();
      S.list.q = '';
      S.list.type = '';
      S.list.difficulty = '';
      if ($('qSearch')) $('qSearch').value = '';
      if ($('qType')) $('qType').value = '';
      if ($('qDiff')) $('qDiff').value = '';
      loadQuestions();
      break;

    case 'open-import':
      e.preventDefault();
      openImport();
      break;

    case 'ai-to-bank':
      e.preventDefault();
      openBankGenerate();
      break;

    case 'new-provider':
      e.preventDefault();
      openProviderEditor(null);
      break;

    case 'edit-provider': {
      e.preventDefault();
      const p = S.data.providers.find((x) => x.id === id);
      if (p) openProviderEditor(p);
      break;
    }

    case 'delete-provider': {
      e.preventDefault();
      const p = S.data.providers.find((x) => x.id === id);
      if (!p) return;
      const ok = await confirmAction({
        title: '删除这条模型配置？',
        body: `「${p.name}」将从列表中移除；若它是当前模型，会自动切换到其他配置。`,
        okText: '删除',
      });
      if (!ok) return;
      try {
        await api(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('已删除', 'ok');
        await refreshData();
        renderSettings();
      } catch (err) {
        toast(errorText(err), 'error');
      }
      break;
    }

    case 'activate-provider':
      e.preventDefault();
      try {
        await api(`/api/providers/${encodeURIComponent(id)}/activate`, { method: 'POST' });
        toast('已切换默认模型', 'ok');
        await refreshData();
        renderSettings();
      } catch (err) {
        toast(errorText(err), 'error');
      }
      break;

    case 'test-provider': {
      e.preventDefault();
      const old = target.textContent;
      target.disabled = true;
      target.textContent = '测试中…';
      try {
        const res = await api(`/api/providers/${encodeURIComponent(id)}/test`, { method: 'POST', timeout: 60000 });
        toast(res.message || '连接正常', 'ok');
      } catch (err) {
        toast(errorText(err), 'error', 5000);
      } finally {
        await refreshData().catch(() => {});
        renderSettings();
      }
      break;
    }

    case 'quit-exam': {
      e.preventDefault();
      const ok = await confirmAction({
        title: '退出这次练习？',
        body: '当前作答不会保存，退出后需要重新开始。',
        okText: '退出',
      });
      if (!ok) return;
      stopTimer();
      S.practice = null;
      route();
      break;
    }

    case 'submit-exam':
      e.preventDefault();
      submitExam();
      break;

    case 'again': {
      e.preventDefault();
      const p = S.practice;
      if (!p) {
        location.hash = '#/practice';
        return;
      }
      if (p.source === 'bank' && p.meta?.bankName) {
        const bank = S.data.banks.find((b) => b.name === p.meta.bankName);
        if (bank) {
          startBankPractice(bank.id, p.questions.length, true);
          return;
        }
      }
      S.practice.answers = {};
      S.result = null;
      setScreen('exam');
      paintExam();
      startTimer();
      break;
    }

    case 'back-home':
      e.preventDefault();
      S.practice = null;
      S.result = null;
      location.hash = '#/practice';
      route();
      break;

    default:
      break;
  }
}

window.addEventListener('hashchange', () => {
  if (S.screen === 'exam') return;
  if (S.screen === 'result') S.screen = 'route';
  route();
});

/* ------------------------------ 全局兜底 ------------------------------ */

// 避免某个未处理的异常让页面「静默失效」：提示一次，并留下控制台记录
let lastFatalAt = 0;
function reportFatal(err) {
  console.error('[app]', err);
  if (Date.now() - lastFatalAt < 2000) return;
  lastFatalAt = Date.now();
  try {
    toast(`操作出错：${String(err?.message || err)}`, 'error', 5000);
  } catch {
    /* toast 容器还没渲染出来，忽略 */
  }
}

window.addEventListener('error', (e) => reportFatal(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => reportFatal(e.reason));

boot().catch((err) => {
  $('app').innerHTML = `
    <div class="empty" style="margin-top:12vh">
      <h3>页面没能启动</h3>
      <p>${esc(errorText(err))}</p>
      <div class="empty__actions">
        <button class="btn btn--primary" type="button" onclick="location.reload()">重新加载</button>
      </div>
    </div>`;
});

/* PWA：注册 service worker（仅 http/https） */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
