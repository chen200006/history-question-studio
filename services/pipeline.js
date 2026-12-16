/**
 * 生成流水线：生成 → 共享题库查重/避重重试 → 二次复核 → 规则校验 → 入库
 */
const { generatePaper } = require('./deepseek');
const { validatePaper } = require('./core');
const { verifyPaper } = require('./verify');

function recalc(checks) {
  const arr = (checks.checks || []).filter((c) => c.code !== 'final');
  const errors = arr.filter((c) => c.level === 'error').length;
  const warns = arr.filter((c) => c.level === 'warn').length;
  arr.push({
    level: errors ? 'error' : 'ok',
    code: 'final',
    message: errors ? `有 ${errors} 项硬性规则未通过，请修改或重新生成`
      : warns ? `结构校验通过，有 ${warns} 项需人工复核` : '全部规则校验通过',
    no: null
  });
  checks.checks = arr;
  checks.passed = errors === 0;
  checks.summary = {
    ok: arr.filter((c) => c.level === 'ok').length,
    warn: warns,
    error: errors
  };
  return checks;
}

async function generateQualified(cfg, bank, progress, opts) {
  const maxTries = (opts && opts.maxTries) || 2;
  let paper = null;
  let dupHits = [];
  let avoid = [];
  let attempt = 0;

  while (attempt < maxTries) {
    attempt++;
    const cfgTry = avoid.length ? { ...cfg, avoid: avoid.join('\n') } : cfg;
    paper = await generatePaper(cfgTry, progress);
    dupHits = bank ? bank.findDuplicates(paper) : [];
    if (!dupHits.length) break;
    if (attempt < maxTries) {
      avoid = dupHits.map((h) => `- 第${h.number}题：${h.preview}`).slice(0, 12);
      const top = Math.max(...dupHits.map((h) => h.similarity));
      progress({ step: 'dedupe', message: `查重命中 ${dupHits.length} 题（最高相似度 ${top.toFixed(2)}），正在避重再生成…` });
    }
  }

  let verify = null;
  let verifyErr = null;
  try {
    progress({ step: 'verify', message: '正在二次复核答案、解析与评分标准…' });
    verify = await verifyPaper(paper);
  } catch (e) {
    verifyErr = e.message || '复核失败';
  }

  const checks = validatePaper(paper, cfg);
  if (dupHits.length) {
    const top = Math.max(...dupHits.map((h) => h.similarity));
    checks.checks.push({
      level: 'warn', code: 'bank_dup',
      message: `与共享题库已有题目相似度较高：第 ${dupHits.map((h) => h.number).join('、')} 题（最高 ${top.toFixed(2)}），已尝试避重，请人工确认或调整`,
      no: null
    });
  } else if (bank) {
    checks.checks.push({ level: 'ok', code: 'bank_dup', message: '与共享题库比对：未发现高度相似题目', no: null });
  }

  if (verifyErr) {
    checks.checks.push({ level: 'warn', code: 'verify_failed', message: '二次复核未完成：' + verifyErr + '；请人工核对答案', no: null });
  } else if (verify && verify.issues.length) {
    verify.issues.forEach((it) => {
      checks.checks.push({
        level: it.level === 'error' ? 'error' : 'warn',
        code: 'verify',
        message: `复核：${it.number ? '第 ' + it.number + ' 题：' : ''}${it.problem}` + (it.suggestion ? `（建议：${it.suggestion}）` : ''),
        no: it.number
      });
    });
  } else {
    checks.checks.push({ level: 'ok', code: 'verify', message: '二次复核未发现答案或评分标准问题', no: null });
  }

  recalc(checks);

  const verifyHasError = !!(verify && verify.issues.some((i) => i.level === 'error'));
  if (bank && !dupHits.length && !verifyHasError) {
    try { bank.addPaper(paper); } catch (_) {}
  }

  return { paper, checks, verify, dupHits, attempt };
}

module.exports = { generateQualified, recalc };