/**
 * 出题工作台 · 独立站点（默认 3200）
 * 广东风格高中历史命题单 → DeepSeek 生成 → 规则校验 → Word 导出
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { normalizeConfig, getConf } = require('./services/deepseek');
const { validatePaper } = require('./services/validate');
const { exportDocx } = require('./services/export');
const { createBank } = require('./services/bank');
const { TaskQueue } = require('./services/queue');
const { generateQualified } = require('./services/pipeline');

const PORT = Number(process.env.STUDIO_PORT || 3200);
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'studio.db'));
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS question_sets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    config_json TEXT NOT NULL,
    paper_json TEXT NOT NULL,
    checks_json TEXT,
    created_at TEXT NOT NULL
  );
`);
const bank = createBank(db);
const queue = new TaskQueue(process.env.STUDIO_CONCURRENCY || 4, process.env.STUDIO_MAX_WAITING || 300);

const app = express();
app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  const c = getConf();
  res.json({ ok: true, model: c.model, hasKey: !!c.key, port: PORT, queue: queue.stats(), bank: bank.stats() });
});

app.get('/api/stats', (req, res) => {
  const rows = db.prepare('SELECT COUNT(*) AS n FROM question_sets').get();
  res.json({ sets: rows ? Number(rows.n) : 0, bank: bank.stats(), queue: queue.stats() });
});

// 规则校验（前端改题后也可重新校验）
app.post('/api/validate', (req, res) => {
  try {
    const cfg = normalizeConfig(req.body.config || {});
    const checks = validatePaper(req.body.paper || {}, cfg);
    res.json({ checks, config: cfg });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 生成（SSE 进度）
app.post('/api/generate', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const send = (obj) => { try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch (_) {} };

  let cfg;
  try {
    cfg = normalizeConfig(req.body || {});
  } catch (e) {
    send({ type: 'error', message: e.message });
    return res.end();
  }

  const ahead = queue.stats().waiting + queue.stats().running;
  send({
    type: 'progress', step: 'plan',
    message: `命题单已确认：${cfg.book}${cfg.unit ? '·' + cfg.unit : ''}，${cfg.mcqCount} 道选择（每题 ${cfg.mcqScore} 分）＋ ${cfg.essayCount} 道非选择（共 ${cfg.essayTotal} 分），满分 ${cfg.mcqCount * cfg.mcqScore + (cfg.essayCount > 0 ? cfg.essayTotal : 0)} 分`
  });
  if (ahead >= queue.limit) {
    send({ type: 'progress', step: 'queue', message: `当前有 ${ahead} 个任务在处理或排队，已进入队列，请稍候…` });
  }

  try {
    const result = await queue.run(
      () => {
        send({ type: 'progress', step: 'start', message: '轮到本次任务，开始调用模型…' });
        return generateQualified(cfg, bank, (p) => send({ type: 'progress', ...p }));
      },
      () => {}
    );
    send({ type: 'progress', step: 'validate', message: '正在汇总规则校验结果…' });
    send({
      type: 'result',
      data: { paper: result.paper, checks: result.checks, config: cfg, meta: { attempt: result.attempt, bank: bank.stats(), queue: queue.stats() } }
    });
  } catch (e) {
    send({ type: 'error', message: e.message || '生成失败' });
  }
  res.end();
});

// 保存
app.post('/api/sets', (req, res) => {
  try {
    const { title, config, paper, checks } = req.body || {};
    if (!paper || !Array.isArray(paper.mcqs) || !Array.isArray(paper.essays)) {
      return res.status(400).json({ error: '缺少试卷内容' });
    }
    const t = String(title || paper.title || '未命名试卷').trim();
    const info = db.prepare(
      'INSERT INTO question_sets (title, config_json, paper_json, checks_json, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(t, JSON.stringify(config || {}), JSON.stringify(paper), JSON.stringify(checks || null), new Date().toISOString());
    res.json({ id: Number(info.lastInsertRowid), title: t });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/sets', (req, res) => {
  const rows = db.prepare('SELECT id, title, config_json, paper_json, created_at FROM question_sets ORDER BY id DESC LIMIT 50').all();
  res.json({
    sets: rows.map((r) => {
      let paper = {}, cfg = {};
      try { paper = JSON.parse(r.paper_json); } catch (_) {}
      try { cfg = JSON.parse(r.config_json); } catch (_) {}
      return {
        id: r.id,
        title: r.title,
        createdAt: r.created_at,
        mcqCount: (paper.mcqs || []).length,
        essayCount: (paper.essays || []).length,
        totalScore: (paper.meta && paper.meta.totalScore) || 0,
        difficulty: cfg.difficulty || ''
      };
    })
  });
});

app.get('/api/sets/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM question_sets WHERE id = ?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: '未找到' });
  let paper = {}, cfg = {}, checks = null;
  try { paper = JSON.parse(r.paper_json); } catch (_) {}
  try { cfg = JSON.parse(r.config_json); } catch (_) {}
  try { checks = r.checks_json ? JSON.parse(r.checks_json) : null; } catch (_) {}
  res.json({ id: r.id, title: r.title, createdAt: r.created_at, paper, config: cfg, checks });
});

app.delete('/api/sets/:id', (req, res) => {
  db.prepare('DELETE FROM question_sets WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// 导出 Word
app.post('/api/export', async (req, res) => {
  try {
    const { title, paper, config, view } = req.body || {};
    if (!paper) return res.status(400).json({ error: '缺少试卷内容' });
    const buf = await exportDocx({ title, paper, config, view: view === 'student' ? 'student' : 'teacher' });
    const fname = String(title || paper.title || '历史试卷').replace(/[\\/:*?"<>|]/g, '_') + (view === 'student' ? '（学生卷）' : '（教师卷）') + '.docx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(fname));
    res.send(buf);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: '内容过大' });
  res.status(500).json({ error: err.message || '服务器错误' });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log('[question-studio] http://127.0.0.1:' + PORT);
});