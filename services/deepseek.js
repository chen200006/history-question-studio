/**
 * 出题工作台：DeepSeek 调用（提示词、归一化、校验都在 services/core.js）
 * 配置沿用上级目录 config.json（只读，不打印 key）
 */
const fs = require('fs');
const path = require('path');
const core = require('./core');

const ROOT = path.join(__dirname, '..', '..');

function loadCfg() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  } catch (_) {
    return {};
  }
}

function getConf() {
  const c = loadCfg();
  return {
    api: c.deepseekUrl || 'https://api.deepseek.com/chat/completions',
    model: c.deepseekModel || 'deepseek-chat',
    key: c.deepseekKey || process.env.DEEPSEEK_KEY || ''
  };
}

function stripFence(s) {
  let t = String(s || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i >= 0 && j > i) t = t.slice(i, j + 1);
  return t;
}

function parseJson(s) {
  return JSON.parse(stripFence(s));
}

async function callChat(messages, opt = {}) {
  const { api, model, key } = getConf();
  if (!key) throw new Error('未配置 DeepSeek 密钥，请检查上级目录 config.json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opt.timeoutMs || 240000);
  const body = {
    model,
    messages,
    temperature: opt.temperature == null ? 0.6 : opt.temperature,
    max_tokens: opt.maxTokens || 6000,
    reasoning_effort: 'none'
  };
  if (opt.jsonMode !== false) body.response_format = { type: 'json_object' };

  const doFetch = async (b) => {
    const r = await fetch(api, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(b)
    });
    const text = await r.text();
    return { r, text };
  };

  try {
    let { r, text } = await doFetch(body);
    // 个别兼容网关不支持 response_format，降级重试一次
    if (!r.ok && r.status === 400 && /response_format/i.test(text)) {
      delete body.response_format;
      ({ r, text } = await doFetch(body));
    }
    if (!r.ok) {
      throw new Error('模型接口返回 ' + r.status + '：' + String(text).slice(0, 240));
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error('模型接口返回的不是 JSON');
    }
    const choice = data.choices && data.choices[0];
    const content = choice && choice.message && choice.message.content;
    if (!content) {
      throw new Error('模型返回内容为空（finish_reason=' + (choice && choice.finish_reason) + '）');
    }
    return content;
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('模型响应超时，请减少题量后重试');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function callJson(messages, opt = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const msgs = attempt === 0
      ? messages
      : messages.concat([
          { role: 'user', content: '上一次输出不是合法 JSON。请只输出一个合法 JSON 对象，不要代码块、不要解释。' }
        ]);
    const content = await callChat(msgs, { ...opt, temperature: attempt === 0 ? (opt.temperature == null ? 0.6 : opt.temperature) : 0.2 });
    try {
      return parseJson(content);
    } catch (e) {
      lastErr = e;
      if (opt.onRetry) opt.onRetry(attempt + 1);
    }
  }
  throw new Error('模型输出无法解析为 JSON：' + (lastErr && lastErr.message));
}

async function generatePaper(cfg, progress) {
  const paper = {
    title: cfg.title,
    meta: {
      subject: cfg.subject,
      book: cfg.book,
      unit: cfg.unit,
      topic: cfg.topic,
      stage: cfg.stage,
      style: cfg.style,
      difficulty: cfg.difficulty,
      duration: cfg.duration,
      totalScore: cfg.mcqCount * cfg.mcqScore + cfg.essayTotal,
      generatedAt: new Date().toISOString()
    },
    mcqs: [],
    essays: []
  };

  if (cfg.mcqCount > 0) {
    progress({ step: 'mcq', message: `正在命制 ${cfg.mcqCount} 道选择题（广东风格·一材一题）…` });
    const data = await callJson(
      [
        { role: 'system', content: core.SYSTEM },
        { role: 'user', content: core.buildMcqPrompt(cfg) }
      ],
      { maxTokens: 7000, temperature: 0.6 }
    );
    if (data && data.error) throw new Error(data.error);
    paper.mcqs = core.normalizeMcq(data.questions || data.mcqs || [], cfg);
    if (paper.mcqs.length === 0) throw new Error('模型没有返回选择题，请重试');
  }

  if (cfg.essayCount > 0) {
    progress({ step: 'essay', message: `正在命制 ${cfg.essayCount} 道非选择题（材料＋设问＋评分标准）…` });
    const data = await callJson(
      [
        { role: 'system', content: core.SYSTEM },
        { role: 'user', content: core.buildEssayPrompt(cfg) }
      ],
      { maxTokens: 8000, temperature: 0.55 }
    );
    if (data && data.error) throw new Error(data.error);
    paper.essays = core.normalizeEssay(data.questions || data.essays || [], cfg);
    if (paper.essays.length === 0) throw new Error('模型没有返回非选择题，请重试');
  }

  return paper;
}

module.exports = {
  normalizeConfig: core.normalizeConfig,
  generatePaper,
  callJson,
  getConf
};