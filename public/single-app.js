/* 广东历史命题工作台 · 单文件离线版
 * 无后端：提示词、校验、渲染、导出全部在浏览器里；生成时直接调用模型接口。
 */
(function () {
  'use strict';

  const HStudioCore = window.HStudioCore;
  const {
    SYSTEM, buildMcqPrompt, buildEssayPrompt,
    normalizeConfig, normalizeMcq, normalizeEssay, validatePaper, sourceUrlCount
  } = HStudioCore;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const DEFAULT_API = 'https://api.deepseek.com/chat/completions';
  const DEFAULT_MODEL = 'deepseek-flash';
  const SETTINGS_KEY = 'gd_studio_settings_v1';
  const HISTORY_KEY = 'gd_studio_history_v1';

  const state = {
    paper: null, config: null, checks: null, title: '', tab: 'teacher', savedId: null, loading: false
  };

  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, ms || 2600);
  }

  /* ================= 模型设置 ================= */
  function getSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; }
    catch (_) { return {}; }
  }
  function setSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (_) {}
  }
  function updateSettingsPill() {
    const s = getSettings();
    const pill = $('btnSettings');
    if (s.key) {
      pill.textContent = '模型：' + (s.model || DEFAULT_MODEL) + ' ✓';
      pill.className = 'pill pill-ok';
    } else {
      pill.textContent = '模型：未配置（点此设置）';
      pill.className = 'pill pill-bad';
    }
  }
  function openSettings() {
    const s = getSettings();
    $('s-api').value = s.api || DEFAULT_API;
    $('s-model').value = s.model || DEFAULT_MODEL;
    $('s-key').value = s.key || '';
    $('settingsModal').hidden = false;
  }
  function closeSettings() { $('settingsModal').hidden = true; }
  function saveSettingsFromUI() {
    const s = {
      api: $('s-api').value.trim() || DEFAULT_API,
      model: $('s-model').value.trim() || DEFAULT_MODEL,
      key: $('s-key').value.trim()
    };
    setSettings(s);
    closeSettings();
    updateSettingsPill();
    toast(s.key ? '模型设置已保存（仅保存在本机浏览器）' : '未填写 API Key，暂时只能看示例卷');
  }

  /* ================= 模型调用（浏览器直连） ================= */
  function stripFence(s) {
    let t = String(s || '').trim();
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const i = t.indexOf('{');
    const j = t.lastIndexOf('}');
    if (i >= 0 && j > i) t = t.slice(i, j + 1);
    return t;
  }
  async function callChat(messages, opt) {
    const st = getSettings();
    if (!st.key) throw new Error('未配置模型 API Key，请点击右上角“模型设置”填写');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), (opt && opt.timeoutMs) || 240000);
    const body = {
      model: st.model || DEFAULT_MODEL,
      messages,
      temperature: opt && opt.temperature != null ? opt.temperature : 0.6,
      max_tokens: (opt && opt.maxTokens) || 6000,
      reasoning_effort: 'none',
      response_format: { type: 'json_object' }
    };
    try {
      const doFetch = () => fetch(st.api || DEFAULT_API, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + st.key },
        body: JSON.stringify(body)
      });
      let r = await doFetch();
      let text = await r.text();
      if (!r.ok && r.status === 400 && /response_format/i.test(text)) {
        delete body.response_format;
        r = await doFetch();
        text = await r.text();
      }
      if (!r.ok) throw new Error('模型接口返回 ' + r.status + '：' + text.slice(0, 240));
      let data;
      try { data = JSON.parse(text); } catch (_) { throw new Error('模型接口返回的不是 JSON'); }
      const ch = data.choices && data.choices[0];
      const content = ch && ch.message && ch.message.content;
      if (!content) throw new Error('模型返回内容为空（finish_reason=' + (ch && ch.finish_reason) + '）');
      return content;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('模型响应超时，请减少题量后重试');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  async function callJson(messages, opt) {
    let lastErr = null;
    for (let i = 0; i < 2; i++) {
      const msgs = i === 0
        ? messages
        : messages.concat([{ role: 'user', content: '上一次输出不是合法 JSON。请只输出一个合法 JSON 对象，不要代码块、不要解释。' }]);
      const content = await callChat(msgs, Object.assign({}, opt, {
        temperature: i === 0 ? ((opt && opt.temperature != null) ? opt.temperature : 0.6) : 0.2
      }));
      try { return JSON.parse(stripFence(content)); } catch (e) { lastErr = e; }
    }
    throw new Error('模型输出无法解析为 JSON：' + (lastErr && lastErr.message));
  }
  async function generatePaper(cfg, progress) {
    const paper = {
      title: cfg.title,
      meta: {
        subject: cfg.subject, book: cfg.book, unit: cfg.unit, topic: cfg.topic,
        stage: cfg.stage, style: cfg.style, difficulty: cfg.difficulty, duration: cfg.duration,
        totalScore: cfg.mcqCount * cfg.mcqScore + (cfg.essayCount > 0 ? cfg.essayTotal : 0),
        generatedAt: new Date().toISOString()
      },
      mcqs: [],
      essays: []
    };
    if (cfg.mcqCount > 0) {
      progress({ step: 'mcq', message: '正在命制 ' + cfg.mcqCount + ' 道选择题（广东风格·一材一题）…' });
      const data = await callJson(
        [{ role: 'system', content: SYSTEM }, { role: 'user', content: buildMcqPrompt(cfg) }],
        { maxTokens: 7000, temperature: 0.6 }
      );
      if (data && data.error) throw new Error(data.error);
      paper.mcqs = normalizeMcq(data.questions || data.mcqs || [], cfg);
      if (!paper.mcqs.length) throw new Error('模型没有返回选择题，请重试');
    }
    if (cfg.essayCount > 0) {
      progress({ step: 'essay', message: '正在命制 ' + cfg.essayCount + ' 道非选择题（材料＋设问＋评分标准）…' });
      const data = await callJson(
        [{ role: 'system', content: SYSTEM }, { role: 'user', content: buildEssayPrompt(cfg) }],
        { maxTokens: 8000, temperature: 0.55 }
      );
      if (data && data.error) throw new Error(data.error);
      paper.essays = normalizeEssay(data.questions || data.essays || [], cfg);
      if (!paper.essays.length) throw new Error('模型没有返回非选择题，请重试');
    }
    return paper;
  }

  /* ================= 二次复核（审题人） ================= */
  const VERIFY_SYSTEM = `你是广东省高中历史教研员，负责审题。你的任务不是重新出题，而是核对下面这份试卷的答案和评分标准是否存在硬伤。

请逐题检查：
1. 选择题：材料信息是否足以推出标定答案；正确项是否符合统编版教材表述；干扰项是否确实错误（不能出现两个都成立）；“教材落点”是否对应。
2. 非选择题：设问是否与材料匹配；参考答案是否覆盖设问、是否符合教材与史实；小问分值合计是否与题头一致；评分标准是否可操作、采分点是否超过分值。
3. 只报告你有把握的问题，不要因为“表述可以更好”而提问题；没有把握的不要列。
4. level 用 "error" 表示确定的事实/答案/分值错误，用 "warn" 表示可能不严谨或需要人工复核。
5. 没有问题就返回空数组 issues。

只输出一个合法 JSON 对象，不要代码块、不要解释：
{"issues":[{"number":题号,"level":"error"或"warn","problem":"具体问题","suggestion":"修改建议"}]}`;

  function compactPaper(paper) {
    return {
      title: paper.title,
      mcqs: (paper.mcqs || []).map((q) => ({
        number: q.number, stem: q.stem, options: q.options, answer: q.answer,
        analysis: q.analysis, textbookPoint: q.textbookPoint, difficulty: q.difficulty
      })),
      essays: (paper.essays || []).map((q) => ({
        number: q.number, title: q.title, score: q.score, textbookPoint: q.textbookPoint,
        material: (q.material || []).map((m) => ({ label: m.label, text: m.text })),
        subquestions: (q.subquestions || []).map((s) => ({
          no: s.no, stem: s.stem, score: s.score, answer: s.answer, scoring: s.scoring
        }))
      }))
    };
  }
  async function verifyPaper(paper) {
    const data = await callJson(
      [{ role: 'system', content: VERIFY_SYSTEM }, { role: 'user', content: JSON.stringify(compactPaper(paper)) }],
      { maxTokens: 4500, temperature: 0.1 }
    );
    const raw = Array.isArray(data && data.issues) ? data.issues : [];
    const issues = raw.slice(0, 30).map((it) => ({
      number: Number(it.number) || null,
      level: it.level === 'error' ? 'error' : 'warn',
      problem: String(it.problem || it.message || '').trim().slice(0, 300),
      suggestion: String(it.suggestion || '').trim().slice(0, 300)
    })).filter((it) => it.problem);
    return { issues };
  }
  function mergeVerify(checks, verify) {
    const arr = (checks.checks || []).filter((c) => c.code !== 'final');
    if (verify && verify.issues.length) {
      verify.issues.forEach((it) => arr.push({
        level: it.level === 'error' ? 'error' : 'warn', code: 'verify',
        message: '复核：' + (it.number ? '第 ' + it.number + ' 题：' : '') + it.problem + (it.suggestion ? '（建议：' + it.suggestion + '）' : ''),
        no: it.number
      }));
    } else {
      arr.push({ level: 'ok', code: 'verify', message: '二次复核未发现答案或评分标准问题', no: null });
    }
    const errors = arr.filter((c) => c.level === 'error').length;
    const warns = arr.filter((c) => c.level === 'warn').length;
    arr.push({
      level: errors ? 'error' : 'ok', code: 'final',
      message: errors ? '有 ' + errors + ' 项硬性规则未通过，请修改或重新生成'
        : warns ? '结构校验通过，有 ' + warns + ' 项需人工复核' : '全部规则校验通过',
      no: null
    });
    checks.checks = arr;
    checks.passed = errors === 0;
    checks.summary = { ok: arr.filter((c) => c.level === 'ok').length, warn: warns, error: errors };
    return checks;
  }

  /* ================= 表单 ================= */
  function readForm() {
    const mcqCount = parseInt($('f-mcqCount').value, 10);
    const mcqScore = parseInt($('f-mcqScore').value, 10);
    const essayCount = parseInt($('f-essayCount').value, 10);
    const essayTotal = parseInt($('f-essayTotal').value, 10);
    const duration = parseInt($('f-duration').value, 10);
    if (!Number.isFinite(mcqCount) || mcqCount < 0 || mcqCount > 16) throw new Error('选择题数量需在 0—16 之间');
    if (!Number.isFinite(essayCount) || essayCount < 0 || essayCount > 4) throw new Error('非选择题数量需在 0—4 之间');
    if (mcqCount === 0 && essayCount === 0) throw new Error('选择题和非选择题至少要有一种');
    if (mcqCount > 0 && (!Number.isFinite(mcqScore) || mcqScore < 1 || mcqScore > 6)) throw new Error('选择题每题分值需在 1—6 之间');
    if (essayCount > 0 && (!Number.isFinite(essayTotal) || essayTotal < essayCount * 6)) throw new Error('非选择题总分过低，每道至少需要 6 分');
    if (!Number.isFinite(duration) || duration < 20 || duration > 120) throw new Error('建议用时需在 20—120 分钟之间');

    const book = $('f-book').value;
    const unit = $('f-unit').value.trim();
    const topic = $('f-topic').value.trim();
    const difficulty = $('f-difficulty').value;
    let title = $('f-title').value.trim();
    if (!title) {
      title = book.replace('选择性必修一', '选必一').replace('选择性必修二', '选必二').replace('选择性必修三', '选必三')
        .replace(' 国家制度与社会治理', '').replace(' 经济与社会生活', '').replace(' 文化交流与传播', '') +
        (unit ? ' ' + unit : '') + (topic ? ' · ' + topic : '') + '（' + difficulty + '）';
    }
    return {
      title, book, unit, topic,
      stage: $('f-stage').value,
      style: $('f-style').value,
      difficulty, mcqCount, mcqScore, essayCount, essayTotal, duration,
      extra: $('f-extra').value.trim()
    };
  }

  function updateSummary() {
    const mcqCount = parseInt($('f-mcqCount').value, 10) || 0;
    const mcqScore = parseInt($('f-mcqScore').value, 10) || 0;
    const essayCount = parseInt($('f-essayCount').value, 10) || 0;
    const essayTotal = parseInt($('f-essayTotal').value, 10) || 0;
    const total = mcqCount * mcqScore + (essayCount > 0 ? essayTotal : 0);
    let plan = '';
    if (essayCount > 0 && essayTotal > 0) {
      const base = Math.floor(essayTotal / essayCount);
      let rest = essayTotal - base * essayCount;
      const arr = [];
      for (let i = 0; i < essayCount; i++) { arr.push(base + (rest > 0 ? 1 : 0)); if (rest > 0) rest--; }
      plan = '，非选择题分值 ' + arr.join('＋');
    }
    $('planSummary').innerHTML =
      '当前命题单：<b>' + mcqCount + '</b> 道选择 × ' + mcqScore + ' 分 ＋ <b>' + essayCount +
      '</b> 道非选择（共 ' + essayTotal + ' 分）' + plan + '，满分 <b>' + total + '</b> 分。';
  }

  /* ================= 生成流程 ================= */
  function setProgressVisible(v) { $('progressPanel').hidden = !v; }
  function addProgress(text, done) {
    const ul = $('progressList');
    const li = document.createElement('li');
    li.textContent = text;
    if (done) li.className = 'done';
    const prev = ul.lastElementChild;
    if (prev) prev.className = 'done';
    ul.appendChild(li);
  }

  function applyResult(data, quiet) {
    state.paper = data.paper;
    state.config = data.config;
    state.checks = data.checks;
    state.title = (data.paper && data.paper.title) || data.config.title || '历史试卷';
    state.tab = 'teacher';
    state.savedId = null;
    renderAll();
    if (!quiet) toast('试卷已生成，规则检查见“规则检查”页');
  }

  async function handleGenerate() {
    if (state.loading) return;
    let cfg;
    try { cfg = normalizeConfig(readForm()); } catch (e) { toast(e.message); return; }
    state.loading = true;
    $('btnGenerate').disabled = true;
    $('btnGenerate').textContent = '正在生成…';
    $('emptyPanel').hidden = true;
    $('resultPanel').hidden = true;
    setProgressVisible(true);
    $('progressTitle').textContent = '正在按广东卷规则出题…';
    $('progressList').innerHTML = '';
    $('errorBox').hidden = true;
    addProgress('已确认命题单：' + cfg.book + (cfg.unit ? '·' + cfg.unit : '') + '，' + cfg.mcqCount + ' 选择 ＋ ' + cfg.essayCount + ' 非选择', false);

    try {
      let got = false;
      const paper = await generatePaper(cfg, (ev) => {
        if (ev.step === 'mcq') $('progressTitle').textContent = '正在命制选择题…';
        else if (ev.step === 'essay') $('progressTitle').textContent = '正在命制非选择题…';
        addProgress(ev.message, false);
      });
      got = true;
      $('progressTitle').textContent = '规则校验中…';
      addProgress('正在按广东卷规范做规则校验…', false);
      const checks = validatePaper(paper, cfg);
      $('progressTitle').textContent = '二次复核中…';
      addProgress('正在让审题人复核答案、解析与评分标准…', false);
      try {
        mergeVerify(checks, await verifyPaper(paper));
      } catch (e) {
        addProgress('二次复核未完成：' + (e.message || '接口异常') + '，答案请人工核对', false);
      }
      state.loading = false;
      $('btnGenerate').disabled = false;
      $('btnGenerate').textContent = '生成试卷';
      setProgressVisible(false);
      applyResult({ paper, config: cfg, checks });
      $('resultPanel').hidden = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (!got) throw new Error('未收到结果');
    } catch (e) {
      state.loading = false;
      $('btnGenerate').disabled = false;
      $('btnGenerate').textContent = '生成试卷';
      $('progressTitle').textContent = '生成失败';
      $('errorBox').hidden = false;
      $('errorBox').textContent = e.message || '生成失败，请稍后重试';
    }
  }

  function loadSample() {
    const sample = window.__SAMPLE_PAPER__;
    if (!sample) { toast('没有内置示例卷'); return; }
    const paper = JSON.parse(JSON.stringify(sample));
    const cfg = {
      title: paper.title,
      subject: '高中历史',
      stage: (paper.meta && paper.meta.stage) || '高二选必',
      book: (paper.meta && paper.meta.book) || '选择性必修一 国家制度与社会治理',
      unit: (paper.meta && paper.meta.unit) || '',
      topic: (paper.meta && paper.meta.topic) || '',
      style: (paper.meta && paper.meta.style) || '广东选择性考试风格',
      difficulty: (paper.meta && paper.meta.difficulty) || '中等',
      mcqCount: paper.mcqs.length,
      mcqScore: paper.mcqs.length ? Number(paper.mcqs[0].score) || 3 : 3,
      essayCount: paper.essays.length,
      essayTotal: paper.essays.reduce((s, q) => s + (Number(q.score) || 0), 0),
      essayScorePlan: paper.essays.map((q) => Number(q.score) || 14),
      duration: (paper.meta && paper.meta.duration) || 60,
      extra: ''
    };
    const checks = validatePaper(paper, cfg);
    setProgressVisible(false);
    applyResult({ paper, config: cfg, checks }, true);
    toast('已加载内置示例卷（6 选择 + 2 非选择，46 分）');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ================= 渲染 ================= */
  function renderAll() {
    const p = state.paper;
    if (!p) return;
    $('emptyPanel').hidden = true;
    $('resultPanel').hidden = false;
    $('paperTitle').textContent = state.title;
    const m = p.meta || {};
    const tags = [];
    tags.push('<span class="meta-tag">满分 ' + esc(m.totalScore || 0) + ' 分</span>');
    tags.push('<span class="meta-tag">建议 ' + esc(m.duration || 0) + ' 分钟</span>');
    tags.push('<span class="meta-tag">选择 ' + (p.mcqs || []).length + ' ＋ 非选择 ' + (p.essays || []).length + '</span>');
    tags.push('<span class="meta-tag diff">' + esc(m.difficulty || '') + '</span>');
    tags.push('<span class="meta-tag">' + esc(m.book || '') + (m.unit ? ' · ' + esc(m.unit) : '') + '</span>');
    $('paperMeta').innerHTML = tags.join('');

    const c = state.checks || { summary: { ok: 0, warn: 0, error: 0 } };
    const badge = $('checkBadge');
    if (c.summary.error > 0) { badge.textContent = c.summary.error + ' 错'; badge.className = 'tab-badge err'; }
    else if (c.summary.warn > 0) { badge.textContent = c.summary.warn + ' 警'; badge.className = 'tab-badge warn'; }
    else { badge.textContent = '通过'; badge.className = 'tab-badge ok'; }
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === state.tab));
    renderTab();
  }

  function renderTab() {
    const el = $('tabContent');
    if (state.tab === 'teacher') el.innerHTML = renderPaper(true);
    else if (state.tab === 'student') el.innerHTML = renderPaper(false);
    else if (state.tab === 'obor') el.innerHTML = renderObor();
    else if (state.tab === 'checks') el.innerHTML = renderChecks();
    else if (state.tab === 'sources') el.innerHTML = renderSources();
  }

  function sourceNames(sources) {
    return (sources || []).map((s) => s.name).filter(Boolean).join('、');
  }
  function sourceFull(sources) {
    const arr = sources || [];
    if (!arr.length) return '<div class="src-line">史料来源：未列出</div>';
    return arr.map((s) => {
      let line = '<b>' + esc(s.name) + '</b>';
      if (s.quote) line += '：“' + esc(s.quote) + '”';
      return '<div class="src-line">' + line + '</div>';
    }).join('');
  }

  function renderMcq(q, teacher) {
    const opts = q.options || {};
    let h = '<div class="q-card">';
    h += '<div class="q-stem"><span class="qno">' + esc(q.number) + '.</span>' + esc(q.stem) + '</div>';
    h += '<div class="opt-grid">';
    ['A', 'B', 'C', 'D'].forEach((k) => {
      const correct = teacher && q.answer === k;
      h += '<div class="opt' + (correct ? ' correct' : '') + '"><b>' + k + '.</b>' + esc(opts[k] || '') + '</div>';
    });
    h += '</div>';
    if (!teacher) {
      const names = sourceNames(q.sources);
      if (names) h += '<div class="src-line">史料出处：' + esc(names) + '</div>';
      return h + '</div>';
    }
    h += '<div class="teacher-box"><div class="ans-line"><span class="ans-badge">答案 ' + esc(q.answer) + '</span>';
    if (q.difficulty) h += '<span class="kv"><b>难度</b> ' + esc(q.difficulty) + '</span>';
    if (q.ability) h += '<span class="kv"><b>能力</b> ' + esc(q.ability) + '</span>';
    if (q.period) h += '<span class="kv"><b>时段</b> ' + esc(q.period) + '</span>';
    h += '</div>';
    if (q.textbookPoint) h += '<p><span class="lbl">教材落点：</span>' + esc(q.textbookPoint) + '</p>';
    if (q.analysis) h += '<p><span class="lbl">解析：</span>' + esc(q.analysis) + '</p>';
    const dt = q.distractorTypes || {};
    const dtText = ['A', 'B', 'C', 'D'].filter((k) => dt[k]).map((k) => k + '—' + dt[k]).join('；');
    if (dtText) h += '<p><span class="lbl">干扰项设计：</span>' + esc(dtText) + '</p>';
    h += sourceFull(q.sources);
    h += '</div></div>';
    return h;
  }

  function renderEssay(q, teacher) {
    let h = '<div class="q-card">';
    h += '<div class="essay-title">' + esc(q.number) + '. ' + esc(q.title || '') + '<span class="e-score">' + esc(q.score) + ' 分</span></div>';
    (q.material || []).forEach((m) => {
      h += '<div class="material-block"><div class="m-label">' + esc(m.label || '材料') + '</div>';
      h += '<div class="m-text">' + esc(m.text || '') + '</div>';
      if (m.source) h += '<div class="m-src">' + esc(m.source) + '</div>';
      h += '</div>';
    });
    (q.subquestions || []).forEach((s) => {
      h += '<div class="subq"><span class="sq-no">' + esc(s.no || '') + '</span> ' + esc(s.stem || '') + '<span class="sq-score">（' + esc(s.score) + ' 分）</span></div>';
    });
    if (teacher) {
      h += '<div class="teacher-box"><div class="ans-line">';
      if (q.difficulty) h += '<span class="kv"><b>难度</b> ' + esc(q.difficulty) + '</span>';
      if (q.ability) h += '<span class="kv"><b>能力</b> ' + esc(q.ability) + '</span>';
      if (q.period) h += '<span class="kv"><b>时段</b> ' + esc(q.period) + '</span>';
      h += '</div>';
      if (q.textbookPoint) h += '<p><span class="lbl">教材落点：</span>' + esc(q.textbookPoint) + '</p>';
      (q.subquestions || []).forEach((s) => {
        h += '<p style="margin-top:7px"><span class="lbl">' + esc(s.no || '') + ' 参考答案：</span>' + esc(s.answer || '') + '</p>';
        if (s.scoring) h += '<p><span class="lbl">评分说明：</span>' + esc(s.scoring) + '</p>';
      });
      h += sourceFull(q.sources);
      h += '</div>';
    }
    h += '</div>';
    return h;
  }

  function renderPaper(teacher) {
    const p = state.paper;
    const m = p.meta || {};
    let h = '';
    h += '<div class="paper-h1">' + esc(state.title) + (teacher ? '（教师卷）' : '（学生卷）') + '</div>';
    h += '<div class="paper-sub">满分 ' + esc(m.totalScore || 0) + ' 分　·　建议用时 ' + esc(m.duration || 0) +
      ' 分钟　·　' + esc(m.book || '') + (m.unit ? '　' + esc(m.unit) : '') + '</div>';
    if (m.isSample) h += '<div class="sample-banner">这是内置示例卷，用于直接查看页面效果；正式命题请配置 API Key 后生成，并核对史料原文。</div>';
    const mcqs = p.mcqs || [];
    const essays = p.essays || [];
    if (mcqs.length) {
      const t = mcqs.reduce((s, q) => s + (Number(q.score) || 0), 0);
      h += '<div class="section-title">一、选择题（共 ' + mcqs.length + ' 小题，每小题 ' + esc(mcqs[0].score) + ' 分，共 ' + t + ' 分）</div>';
      mcqs.forEach((q) => { h += renderMcq(q, teacher); });
    }
    if (essays.length) {
      const t = essays.reduce((s, q) => s + (Number(q.score) || 0), 0);
      h += '<div class="section-title">二、非选择题（共 ' + essays.length + ' 小题，共 ' + t + ' 分）</div>';
      essays.forEach((q) => { h += renderEssay(q, teacher); });
    }
    if (!teacher) {
      const names = [];
      mcqs.concat(essays).forEach((q) => (q.sources || []).forEach((s) => {
        if (s.name && !names.includes(s.name) && !/未找到足够/.test(s.name)) names.push(s.name);
      }));
      if (names.length) {
        h += '<div class="section-title">史料来源</div>';
        h += '<div class="src-line">' + names.map((n, i) => (i + 1) + '. ' + esc(n)).join('<br>') + '</div>';
      }
    }
    return h;
  }

  function renderObor() {
    const p = state.paper;
    const all = (p.mcqs || []).concat(p.essays || []);
    let h = '<div class="section-title">双向细目表</div>';
    h += '<table class="obor-table"><thead><tr><th>题号</th><th>题型</th><th>教材落点 / 考查内容</th><th>时段</th><th>能力层级</th><th>难度</th><th>分值</th></tr></thead><tbody>';
    all.forEach((q) => {
      h += '<tr><td class="num">' + esc(q.number) + '</td><td>' + (q.type === '选择题' ? '选择题' : '非选择题') + '</td><td>' +
        esc(q.textbookPoint || '—') + '</td><td>' + esc(q.period || '—') + '</td><td>' + esc(q.ability || '—') + '</td><td>' +
        esc(q.difficulty || '—') + '</td><td class="num">' + esc(q.score) + '</td></tr>';
    });
    const total = all.reduce((s, q) => s + (Number(q.score) || 0), 0);
    h += '<tr><td class="num"><b>合计</b></td><td></td><td></td><td></td><td></td><td></td><td class="num"><b>' + total + '</b></td></tr></tbody></table>';
    return h;
  }

  function renderChecks() {
    const c = state.checks || { summary: { ok: 0, warn: 0, error: 0 }, checks: [] };
    const s = c.summary;
    let h = '<div class="section-title">规则检查</div><div class="checks-summary">';
    h += '<span class="check-chip ok">通过 ' + s.ok + ' 项</span>';
    h += '<span class="check-chip warn">需复核 ' + s.warn + ' 项</span>';
    h += '<span class="check-chip err">错误 ' + s.error + ' 项</span>';
    h += '<span class="check-chip ' + (c.passed ? 'ok' : 'err') + '" style="margin-left:auto">' + (c.passed ? '结构校验通过' : '未通过') + '</span></div>';
    h += '<div class="check-list">';
    (c.checks || []).forEach((item) => {
      const icon = item.level === 'ok' ? '✓' : item.level === 'warn' ? '!' : '✕';
      h += '<div class="check-item ' + esc(item.level) + '"><span class="ci-icon">' + icon + '</span><span>' + esc(item.message) + '</span><span class="ci-code">' + esc(item.code || '') + '</span></div>';
    });
    h += '</div><div class="src-line" style="margin-top:12px">提示：校验只负责结构、分值和来源数量/域名是否齐全，史料是否忠实原文、设问是否严密仍需教师本人过目。</div>';
    return h;
  }

  function renderSources() {
    const p = state.paper;
    const all = (p.mcqs || []).concat(p.essays || []);
    let h = '<div class="section-title">史料来源（文字版）</div>';
    let n = 0;
    all.forEach((q) => {
      (q.sources || []).forEach((s) => {
        n++;
        h += '<div class="source-card"><div class="sc-head"><span>第 ' + esc(q.number) + ' 题</span>' + esc(s.name || '未命名来源') + '</div>';
        if (s.quote) h += '<div class="sc-quote">“' + esc(s.quote) + '”</div>';
        const cnt = sourceUrlCount(s);
        h += '<div class="sc-urls">' + (cnt >= 2 ? '已登记 ' + cnt + ' 个核对来源，使用前请教师检索原文核对。' : '来源不足两个，请人工补查。') + '</div>';
        h += '</div>';
      });
    });
    if (!n) h += '<div class="muted">本卷没有列出史料来源。</div>';
    return h;
  }

  /* ================= 本机历史 ================= */
  function getHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') || []; } catch (_) { return []; }
  }
  function setHistory(arr) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(arr.slice(0, 20))); } catch (_) { toast('浏览器存储已满，未能保存'); }
  }
  function loadSets() {
    const list = $('historyList');
    const sets = getHistory();
    if (!sets.length) { list.innerHTML = '<div class="muted">暂无记录</div>'; return; }
    list.innerHTML = sets.map((s) => {
      const d = new Date(s.createdAt);
      const ds = isNaN(d) ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      return '<div class="history-item" data-id="' + s.id + '"><div style="min-width:0"><div class="hi-title">' + esc(s.title) + '</div>' +
        '<div class="hi-sub">' + ds + ' · 选择 ' + ((s.paper.mcqs || []).length) + ' ＋ 非选择 ' + ((s.paper.essays || []).length) + '</div></div>' +
        '<button class="history-del" data-del="' + s.id + '" title="删除">×</button></div>';
    }).join('');
  }
  function saveSet() {
    if (!state.paper) return;
    const arr = getHistory();
    const id = Date.now();
    arr.unshift({ id, title: state.title, createdAt: new Date().toISOString(), paper: state.paper, config: state.config, checks: state.checks });
    setHistory(arr);
    state.savedId = id;
    loadSets();
    toast('已保存到本机历史（最多保留 20 份）');
  }
  function openSet(id) {
    const s = getHistory().find((x) => String(x.id) === String(id));
    if (!s) return;
    state.paper = s.paper; state.config = s.config; state.checks = s.checks; state.title = s.title; state.tab = 'teacher';
    setProgressVisible(false);
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function deleteSet(id) {
    if (!confirm('删除这份试卷记录？')) return;
    setHistory(getHistory().filter((x) => String(x.id) !== String(id)));
    loadSets();
    toast('已删除');
  }

  /* ================= 导出 Word（.doc） ================= */
  function docEsc(s) { return esc(s).replace(/\n/g, '<br>'); }
  function buildDocHtml(teacher) {
    const p = state.paper;
    const m = p.meta || {};
    const mcqs = p.mcqs || [];
    const essays = p.essays || [];
    let body = '';
    body += '<h1>' + docEsc(state.title) + (teacher ? '（教师卷）' : '（学生卷）') + '</h1>';
    body += '<p class="sub">满分 ' + docEsc(m.totalScore || 0) + ' 分　·　建议用时 ' + docEsc(m.duration || 0) + ' 分钟　·　范围：' +
      docEsc(m.book || '') + (m.unit ? ' ' + docEsc(m.unit) : '') + (m.topic ? '　主题：' + docEsc(m.topic) : '') + '</p>';
    if (mcqs.length) {
      const t = mcqs.reduce((s, q) => s + (Number(q.score) || 0), 0);
      body += '<h2>一、选择题（本大题共 ' + mcqs.length + ' 小题，每小题 ' + docEsc(mcqs[0].score) + ' 分，共 ' + t + ' 分）</h2>';
      mcqs.forEach((q) => {
        const opts = q.options || {};
        body += '<div class="q"><div class="stem"><b>' + docEsc(q.number) + '.</b> ' + docEsc(q.stem) + '</div>';
        ['A', 'B', 'C', 'D'].forEach((k) => {
          body += '<div class="opt">' + k + '. ' + docEsc(opts[k] || '') + '</div>';
        });
        body += '</div>';
        if (teacher) {
          body += '<div class="tbox"><b>【答案】' + docEsc(q.answer) + '</b><br>';
          body += '<b>【解析】</b>' + docEsc(q.analysis || '') + '<br>';
          body += '<b>【教材落点】</b>' + docEsc(q.textbookPoint || '') +
            '　<b>【时段】</b>' + docEsc(q.period || '') + '　<b>【难度】</b>' + docEsc(q.difficulty || '') + '　<b>【能力】</b>' + docEsc(q.ability || '') + '<br>';
          const dt = q.distractorTypes || {};
          body += '<b>【干扰项设计】</b>' + ['A', 'B', 'C', 'D'].filter((k) => dt[k]).map((k) => k + '—' + docEsc(dt[k])).join('；') + '<br>';
          body += '<b>【史料来源】</b>' + (q.sources || []).map((s) => docEsc(s.name) + (s.quote ? '：“' + docEsc(s.quote) + '”' : '')).join('；') + '</div>';
        }
      });
    }
    if (essays.length) {
      const t = essays.reduce((s, q) => s + (Number(q.score) || 0), 0);
      body += '<h2>二、非选择题（本大题共 ' + essays.length + ' 小题，共 ' + t + ' 分）</h2>';
      essays.forEach((q) => {
        body += '<div class="q"><div class="stem"><b>' + docEsc(q.number) + '. ' + docEsc(q.title || '') + '（' + docEsc(q.score) + ' 分）</b></div>';
        (q.material || []).forEach((mt) => {
          body += '<div class="mat"><b>' + docEsc(mt.label || '材料') + '</b>　' + docEsc(mt.text || '') +
            (mt.source ? '<div class="src">' + docEsc(mt.source) + '</div>' : '') + '</div>';
        });
        (q.subquestions || []).forEach((s) => {
          body += '<div class="stem">' + docEsc(s.no || '') + ' ' + docEsc(s.stem || '') + '（' + docEsc(s.score) + ' 分）</div>';
        });
        body += '</div>';
        if (teacher) {
          body += '<div class="tbox"><b>【参考答案与评分标准】</b><br>';
          (q.subquestions || []).forEach((s) => {
            body += '<div><b>' + docEsc(s.no || '') + '</b> ' + docEsc(s.answer || '') + '</div>';
            if (s.scoring) body += '<div>' + docEsc(s.scoring) + '</div>';
          });
          body += '<div><b>【教材落点】</b>' + docEsc(q.textbookPoint || '') + '　<b>【难度】</b>' + docEsc(q.difficulty || '') + '</div>';
          body += '<div><b>【史料来源】</b>' + (q.sources || []).map((s) => docEsc(s.name) + (s.quote ? '：“' + docEsc(s.quote) + '”' : '')).join('；') + '</div></div>';
        }
      });
    }
    if (!teacher) {
      const names = [];
      mcqs.concat(essays).forEach((q) => (q.sources || []).forEach((s) => {
        if (s.name && !names.includes(s.name) && !/未找到足够/.test(s.name)) names.push(s.name);
      }));
      if (names.length) {
        body += '<h2>史料来源</h2>';
        body += names.map((n, i) => '<div style="font-size:9pt">' + (i + 1) + '. ' + docEsc(n) + '</div>').join('');
      }
    } else {
      body += '<h2>双向细目表</h2><table><tr><th>题号</th><th>题型</th><th>教材落点</th><th>时段</th><th>能力层级</th><th>难度</th><th>分值</th></tr>';
      mcqs.concat(essays).forEach((q) => {
        body += '<tr><td>' + docEsc(q.number) + '</td><td>' + (q.type === '选择题' ? '选择题' : '非选择题') + '</td><td>' +
          docEsc(q.textbookPoint || '') + '</td><td>' + docEsc(q.period || '') + '</td><td>' + docEsc(q.ability || '') + '</td><td>' +
          docEsc(q.difficulty || '') + '</td><td>' + docEsc(q.score) + '</td></tr>';
      });
      body += '</table>';
      body += '<h2>史料来源（文字版）</h2>';
      let n = 1;
      mcqs.concat(essays).forEach((q) => (q.sources || []).forEach((s) => {
        body += '<div style="font-size:9pt">' + (n++) + '. 第 ' + docEsc(q.number) + ' 题：' + docEsc(s.name || '') +
          (s.quote ? '（引文：“' + docEsc(s.quote) + '”）' : '') + '</div>';
      }));
    }
    const css = '@page{size:A4;margin:2cm 1.8cm}body{font-family:"宋体",SimSun;font-size:10.5pt;line-height:1.6;color:#000}h1{font-family:"黑体",SimHei;font-size:16pt;text-align:center;margin:0 0 6pt}.sub{text-align:center;font-size:9pt;color:#333;margin:0 0 12pt}h2{font-family:"黑体",SimHei;font-size:11pt;margin:12pt 0 6pt}.q{margin:0 0 8pt}.stem{font-size:10.5pt;margin:2pt 0}.opt{margin:0 0 0 18pt}.mat{border:1px solid #999;background:#f7f7f7;padding:6pt 8pt;margin:4pt 0;font-family:"楷体",KaiTi}.src{text-align:right;font-size:9pt;color:#333}.tbox{border-left:3px solid #9b3b2e;background:#f7f2e8;padding:6pt 8pt;margin:5pt 0 10pt;font-size:9.5pt}table{border-collapse:collapse;width:100%;font-size:8.5pt}th,td{border:1px solid #000;padding:3pt 4pt;text-align:left;vertical-align:top}th{background:#eee}';
    return '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>' +
      docEsc(state.title) + '</title><style>' + css + '</style></head><body>' + body + '</body></html>';
  }

  function exportWord(teacher) {
    if (!state.paper) return;
    try {
      const html = buildDocHtml(teacher);
      const blob = new Blob(['\ufeff' + html], { type: 'application/msword;charset=utf-8' });
      const fname = String(state.title || '历史试卷').replace(/[\\/:*?"<>|]/g, '_') + (teacher ? '（教师卷）' : '（学生卷）') + '.doc';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('已导出 ' + fname + '（Word 可直接打开）');
    } catch (e) {
      toast(e.message || '导出失败');
    }
  }

  /* ================= 事件 ================= */
  function bind() {
    ['f-mcqCount', 'f-mcqScore', 'f-essayCount', 'f-essayTotal'].forEach((id) => {
      $(id).addEventListener('input', updateSummary);
    });
    $('btnGenerate').addEventListener('click', handleGenerate);
    $('btnSample').addEventListener('click', loadSample);
    $('btnReset').addEventListener('click', () => {
      state.paper = null; state.config = null; state.checks = null; state.title = ''; state.savedId = null;
      $('resultPanel').hidden = true;
      $('progressPanel').hidden = true;
      $('emptyPanel').hidden = false;
      toast('已清空当前结果');
    });
    $('btnSave').addEventListener('click', saveSet);
    $('btnExportTeacher').addEventListener('click', () => exportWord(true));
    $('btnExportStudent').addEventListener('click', () => exportWord(false));
    $('btnPrint').addEventListener('click', () => window.print());
    $('btnRefreshSets').addEventListener('click', loadSets);
    $('historyList').addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) { e.stopPropagation(); deleteSet(del.dataset.del); return; }
      const item = e.target.closest('.history-item');
      if (item) openSet(item.dataset.id);
    });
    $('tabs').addEventListener('click', (e) => {
      const t = e.target.closest('.tab');
      if (!t) return;
      state.tab = t.dataset.tab;
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      renderTab();
    });
    $('btnSettings').addEventListener('click', openSettings);
    $('btnSettingsCancel').addEventListener('click', closeSettings);
    $('btnSettingsSave').addEventListener('click', saveSettingsFromUI);
    $('settingsModal').addEventListener('click', (e) => { if (e.target === $('settingsModal')) closeSettings(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSettings(); });
  }

  bind();
  updateSummary();
  updateSettingsPill();
  loadSets();
  if (location.hash === '#sample') loadSample();
})();