/**
 * 二次复核：让模型换一个“审题人”角色，专门核对答案、解析与评分标准。
 * 只报告确定的问题；复核结果会并入规则检查，不直接改题。
 */
const { callJson } = require('./deepseek');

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
  const payload = compactPaper(paper);
  const data = await callJson(
    [
      { role: 'system', content: VERIFY_SYSTEM },
      { role: 'user', content: JSON.stringify(payload) }
    ],
    { maxTokens: 4500, temperature: 0.1 }
  );
  const raw = Array.isArray(data && data.issues) ? data.issues : [];
  const issues = raw.slice(0, 30).map((it) => ({
    number: Number(it.number) || null,
    level: it.level === 'error' ? 'error' : 'warn',
    problem: String(it.problem || it.message || '').trim().slice(0, 300),
    suggestion: String(it.suggestion || '').trim().slice(0, 300)
  })).filter((it) => it.problem);
  return { issues, ok: !issues.some((i) => i.level === 'error') };
}

module.exports = { verifyPaper, compactPaper };