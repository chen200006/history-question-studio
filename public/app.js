/* 广东历史命题工作台 前端逻辑 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const state = {
    paper: null,
    config: null,
    checks: null,
    title: '',
    tab: 'teacher',
    savedId: null,
    loading: false
  };

  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, ms || 2600);
  }

  function shortBook(book) {
    const map = {
      '选择性必修一 国家制度与社会治理': '选必一·国家制度与社会治理',
      '选择性必修二 经济与社会生活': '选必二·经济与社会生活',
      '选择性必修三 文化交流与传播': '选必三·文化交流与传播',
      '中外历史纲要（上）': '纲要上',
      '中外历史纲要（下）': '纲要下'
    };
    return map[book] || book;
  }

  /* ---------- 表单 ---------- */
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
      title = shortBook(book) + (unit ? ' ' + unit : '') + (topic ? ' · ' + topic : '') + '（' + difficulty + '）';
    }
    return {
      title, book, unit, topic,
      stage: $('f-stage').value,
      style: $('f-style').value,
      difficulty,
      mcqCount, mcqScore, essayCount, essayTotal, duration,
      extra: $('f-extra').value.trim()
    };
  }

  function updateSummary() {
    const mcqCount = parseInt($('f-mcqCount').value, 10) || 0;
    const mcqScore = parseInt($('f-mcqScore').value, 10) || 0;
    const essayCount = parseInt($('f-essayCount').value, 10) || 0;
    const essayTotal = parseInt($('f-essayTotal').value, 10) || 0;
    const total = mcqCount * mcqScore + essayTotal;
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

  /* ---------- 生成 ---------- */
  function setProgressVisible(visible) {
    $('progressPanel').hidden = !visible;
  }

  function addProgress(text, done) {
    const ul = $('progressList');
    const li = document.createElement('li');
    li.textContent = text;
    if (done) li.className = 'done';
    ul.appendChild(li);
    ul.scrollTop = ul.scrollHeight;
  }

  function markProgressDone() {
    $('progressList').querySelectorAll('li').forEach((li) => { li.className = 'done'; });
  }

  async function handleGenerate() {
    if (state.loading) return;
    let cfg;
    try { cfg = readForm(); } catch (e) { toast(e.message); return; }

    state.loading = true;
    state.savedId = null;
    $('btnGenerate').disabled = true;
    $('btnGenerate').textContent = '正在生成…';
    $('emptyPanel').hidden = true;
    $('resultPanel').hidden = true;
    $('progressPanel').hidden = false;
    $('progressTitle').textContent = '正在生成试卷…';
    $('progressList').innerHTML = '';
    $('errorBox').hidden = true;
    $('errorBox').textContent = '';
    addProgress('已提交命题单，等待模型响应…', false);

    let gotResult = false;
    let gotError = null;
    const handleEvent = (ev) => {
      if (!ev || !ev.type) return;
      if (ev.type === 'progress') {
        if (ev.step === 'plan') {
          $('progressTitle').textContent = '命题单已确认';
          addProgress(ev.message, false);
        } else if (ev.step === 'validate') {
          $('progressTitle').textContent = '规则校验中…';
          addProgress(ev.message, false);
        } else if (ev.step === 'queue') {
          $('progressTitle').textContent = '正在排队…';
          addProgress(ev.message, false);
        } else if (ev.step === 'start') {
          $('progressTitle').textContent = '开始生成…';
          addProgress(ev.message, false);
        } else if (ev.step === 'dedupe') {
          $('progressTitle').textContent = '查重与避重中…';
          addProgress(ev.message, false);
        } else if (ev.step === 'verify') {
          $('progressTitle').textContent = '二次复核中…';
          addProgress(ev.message, false);
        } else {
          $('progressTitle').textContent = ev.step === 'mcq' ? '正在命制选择题…' : '正在命制非选择题…';
          addProgress(ev.message, false);
        }
      } else if (ev.type === 'result') {
        gotResult = true;
        const d = ev.data || {};
        state.paper = d.paper;
        state.config = d.config || cfg;
        state.checks = d.checks;
        state.title = (d.paper && d.paper.title) || cfg.title;
        state.tab = 'teacher';
        state.savedId = null;
        markProgressDone();
        $('progressTitle').textContent = '生成完成，规则校验已完成';
        addProgress('试卷已生成：' + ((d.paper.mcqs || []).length) + ' 道选择＋' + ((d.paper.essays || []).length) + ' 道非选择', true);
        renderAll();
        setProgressVisible(false);
        $('resultPanel').hidden = false;
      } else if (ev.type === 'error') {
        gotError = ev.message || '生成失败';
      }
    };

    try {
      const resp = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      if (!resp.ok || !resp.body) {
        let msg = '生成请求失败（HTTP ' + resp.status + '）';
        try { const j = await resp.json(); if (j.error) msg = j.error; } catch (_) {}
        throw new Error(msg);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const consume = (chunk) => {
        chunk.split('\n').forEach((line) => {
          if (!line.startsWith('data:')) return;
          const raw = line.slice(5).trim();
          if (!raw) return;
          try { handleEvent(JSON.parse(raw)); } catch (_) {}
        });
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          consume(buf.slice(0, idx));
          buf = buf.slice(idx + 2);
        }
      }
      if (buf.trim()) consume(buf);
      if (gotError) throw new Error(gotError);
      if (!gotResult) throw new Error('连接结束但没有收到结果，请重试');
    } catch (e) {
      state.loading = false;
      $('btnGenerate').disabled = false;
      $('btnGenerate').textContent = '生成试卷';
      $('progressTitle').textContent = '生成失败';
      $('errorBox').hidden = false;
      $('errorBox').textContent = e.message || '生成失败，请稍后重试';
      addProgress('失败：' + (e.message || '未知错误'), false);
      return;
    }
    state.loading = false;
    $('btnGenerate').disabled = false;
    $('btnGenerate').textContent = '生成试卷';
  }

  /* ---------- 渲染 ---------- */
  function renderAll() {
    const p = state.paper;
    if (!p) return;
    $('emptyPanel').hidden = true;
    $('resultPanel').hidden = false;
    $('paperTitle').textContent = state.title;
    const m = p.meta || {};
    const mcqCount = (p.mcqs || []).length;
    const essayCount = (p.essays || []).length;
    const tags = [];
    tags.push('<span class="meta-tag">满分 ' + esc(m.totalScore || 0) + ' 分</span>');
    tags.push('<span class="meta-tag">建议 ' + esc(m.duration || 0) + ' 分钟</span>');
    tags.push('<span class="meta-tag">选择 ' + mcqCount + ' ＋ 非选择 ' + essayCount + '</span>');
    tags.push('<span class="meta-tag diff">' + esc(m.difficulty || '') + '</span>');
    tags.push('<span class="meta-tag">' + esc(m.book || '') + (m.unit ? ' · ' + esc(m.unit) : '') + '</span>');
    $('paperMeta').innerHTML = tags.join('');

    const c = state.checks || { summary: { ok: 0, warn: 0, error: 0 } };
    const badge = $('checkBadge');
    if (c.summary.error > 0) { badge.textContent = c.summary.error + ' 错'; badge.className = 'tab-badge err'; }
    else if (c.summary.warn > 0) { badge.textContent = c.summary.warn + ' 警'; badge.className = 'tab-badge warn'; }
    else { badge.textContent = '通过'; badge.className = 'tab-badge ok'; }

    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.tab === state.tab);
    });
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
    h += '<div class="teacher-box">';
    h += '<div class="ans-line"><span class="ans-badge">答案 ' + esc(q.answer) + '</span>';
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
    h += '<div class="essay-title">' + esc(q.number) + '. ' + esc(q.title || '') +
      '<span class="e-score">' + esc(q.score) + ' 分</span></div>';
    (q.material || []).forEach((m) => {
      h += '<div class="material-block"><div class="m-label">' + esc(m.label || '材料') + '</div>';
      h += '<div class="m-text">' + esc(m.text || '') + '</div>';
      if (m.source) h += '<div class="m-src">' + esc(m.source) + '</div>';
      h += '</div>';
    });
    (q.subquestions || []).forEach((s) => {
      h += '<div class="subq"><span class="sq-no">' + esc(s.no || '') + '</span> ' + esc(s.stem || '') +
        '<span class="sq-score">（' + esc(s.score) + ' 分）</span></div>';
    });
    if (teacher) {
      h += '<div class="teacher-box">';
      h += '<div class="ans-line">';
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
    h += '<div class="paper-h1">' + esc(p.title) + (teacher ? '（教师卷）' : '（学生卷）') + '</div>';
    h += '<div class="paper-sub">满分 ' + esc(m.totalScore || 0) + ' 分　·　建议用时 ' + esc(m.duration || 0) +
      ' 分钟　·　' + esc(m.book || '') + (m.unit ? '　' + esc(m.unit) : '') + '</div>';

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
      h += '<tr>';
      h += '<td class="num">' + esc(q.number) + '</td>';
      h += '<td>' + (q.type === '选择题' ? '选择题' : '非选择题') + '</td>';
      h += '<td>' + esc(q.textbookPoint || '—') + '</td>';
      h += '<td>' + esc(q.period || '—') + '</td>';
      h += '<td>' + esc(q.ability || '—') + '</td>';
      h += '<td>' + esc(q.difficulty || '—') + '</td>';
      h += '<td class="num">' + esc(q.score) + '</td>';
      h += '</tr>';
    });
    const total = all.reduce((s, q) => s + (Number(q.score) || 0), 0);
    h += '<tr><td class="num"><b>合计</b></td><td></td><td></td><td></td><td></td><td></td><td class="num"><b>' + total + '</b></td></tr>';
    h += '</tbody></table>';
    return h;
  }

  function renderChecks() {
    const c = state.checks || { summary: { ok: 0, warn: 0, error: 0 }, checks: [] };
    const s = c.summary;
    let h = '<div class="section-title">规则检查</div>';
    h += '<div class="checks-summary">';
    h += '<span class="check-chip ok">通过 ' + s.ok + ' 项</span>';
    h += '<span class="check-chip warn">需复核 ' + s.warn + ' 项</span>';
    h += '<span class="check-chip err">错误 ' + s.error + ' 项</span>';
    h += '<span class="check-chip ' + (c.passed ? 'ok' : 'err') + '" style="margin-left:auto">' + (c.passed ? '结构校验通过' : '未通过') + '</span>';
    h += '</div>';
    h += '<div class="check-list">';
    (c.checks || []).forEach((item) => {
      const icon = item.level === 'ok' ? '✓' : item.level === 'warn' ? '!' : '✕';
      h += '<div class="check-item ' + esc(item.level) + '">';
      h += '<span class="ci-icon">' + icon + '</span>';
      h += '<span>' + esc(item.message) + '</span>';
      h += '<span class="ci-code">' + esc(item.code || '') + '</span>';
      h += '</div>';
    });
    h += '</div>';
    h += '<div class="src-line" style="margin-top:12px">提示：校验只负责结构、分值和来源是否齐全，史料是否忠实原文、设问是否严密仍需教师本人过目。</div>';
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
        h += '<div class="source-card">';
        h += '<div class="sc-head"><span>第 ' + esc(q.number) + ' 题</span>' + esc(s.name || '未命名来源') + '</div>';
        if (s.quote) h += '<div class="sc-quote">“' + esc(s.quote) + '”</div>';
        const urls = (s.urls || []).filter(Boolean);
        h += '<div class="sc-urls">' + (urls.length
          ? '已登记 ' + urls.length + ' 个核对来源，使用前请教师检索原文核对。'
          : '未附核对来源，请人工检索两个以上独立来源。') + '</div>';
        h += '</div>';
      });
    });
    if (!n) h += '<div class="muted">本卷没有列出史料来源。</div>';
    return h;
  }

  /* ---------- 保存 / 历史 ---------- */
  async function loadSets() {
    try {
      const r = await fetch('/api/sets');
      const data = await r.json();
      const list = $('historyList');
      if (!data.sets || !data.sets.length) {
        list.innerHTML = '<div class="muted">暂无记录</div>';
        return;
      }
      list.innerHTML = data.sets.map((s) => {
        const d = new Date(s.createdAt);
        const ds = isNaN(d) ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        return '<div class="history-item" data-id="' + s.id + '">' +
          '<div style="min-width:0"><div class="hi-title">' + esc(s.title) + '</div>' +
          '<div class="hi-sub">' + ds + ' · 选择 ' + s.mcqCount + ' ＋ 非选择 ' + s.essayCount + ' · ' + esc(s.difficulty || '') + '</div></div>' +
          '<button class="history-del" data-del="' + s.id + '" title="删除">×</button></div>';
      }).join('');
    } catch (_) {
      $('historyList').innerHTML = '<div class="muted">读取历史记录失败</div>';
    }
  }

  async function openSet(id) {
    try {
      const r = await fetch('/api/sets/' + id);
      if (!r.ok) throw new Error('读取失败');
      const d = await r.json();
      state.paper = d.paper;
      state.config = d.config || {};
      state.checks = d.checks || { summary: { ok: 0, warn: 0, error: 0 }, checks: [] };
      state.title = d.title;
      state.savedId = d.id;
      state.tab = 'teacher';
      setProgressVisible(false);
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      toast(e.message || '读取失败');
    }
  }

  async function saveSet() {
    if (!state.paper) return;
    const btn = $('btnSave');
    btn.disabled = true;
    try {
      const r = await fetch('/api/sets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: state.title, config: state.config, paper: state.paper, checks: state.checks })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '保存失败');
      state.savedId = d.id;
      toast('已保存到历史记录 #' + d.id);
      loadSets();
    } catch (e) {
      toast(e.message || '保存失败');
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteSet(id) {
    if (!confirm('删除这份试卷记录？')) return;
    try {
      await fetch('/api/sets/' + id, { method: 'DELETE' });
      if (state.savedId === Number(id)) state.savedId = null;
      loadSets();
      toast('已删除');
    } catch (_) {
      toast('删除失败');
    }
  }

  /* ---------- 导出 ---------- */
  async function doExport(view) {
    if (!state.paper) return;
    const btn = view === 'teacher' ? $('btnExportTeacher') : $('btnExportStudent');
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = '导出中…';
    try {
      const r = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: state.title, paper: state.paper, config: state.config, view })
      });
      if (!r.ok) {
        let msg = '导出失败';
        try { const j = await r.json(); if (j.error) msg = j.error; } catch (_) {}
        throw new Error(msg);
      }
      const blob = await r.blob();
      const fname = (state.title || '历史试卷').replace(/[\\/:*?"<>|]/g, '_') + (view === 'teacher' ? '（教师卷）' : '（学生卷）') + '.docx';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('已导出 ' + fname);
    } catch (e) {
      toast(e.message || '导出失败');
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
    }
  }

  /* ---------- 事件 ---------- */
  function bind() {
    ['f-mcqCount', 'f-mcqScore', 'f-essayCount', 'f-essayTotal'].forEach((id) => {
      $(id).addEventListener('input', updateSummary);
    });
    $('btnGenerate').addEventListener('click', handleGenerate);
    $('btnReset').addEventListener('click', () => {
      state.paper = null; state.config = null; state.checks = null; state.title = ''; state.savedId = null;
      $('resultPanel').hidden = true;
      $('progressPanel').hidden = true;
      $('emptyPanel').hidden = false;
    });
    $('btnSave').addEventListener('click', saveSet);
    $('btnExportTeacher').addEventListener('click', () => doExport('teacher'));
    $('btnExportStudent').addEventListener('click', () => doExport('student'));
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
  }

  async function checkHealth() {
    const pill = $('healthPill');
    try {
      const r = await fetch('/api/health');
      const d = await r.json();
      if (d.ok && d.hasKey) {
        pill.textContent = '模型已连接 · ' + d.model;
        pill.className = 'pill pill-ok';
      } else {
        pill.textContent = '未配置模型密钥';
        pill.className = 'pill pill-bad';
      }
    } catch (_) {
      pill.textContent = '服务未连接';
      pill.className = 'pill pill-bad';
    }
  }

  bind();
  updateSummary();
  loadSets();
  checkHealth();
  const qs = new URLSearchParams(location.search);
  const urlSet = qs.get('set');
  if (urlSet) {
    openSet(urlSet).then(() => {
      const t = qs.get('tab');
      if (t && ['teacher', 'student', 'obor', 'checks', 'sources'].includes(t)) {
        state.tab = t;
        document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === t));
        renderTab();
      }
    });
  }
})();