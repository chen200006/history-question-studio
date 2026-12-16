/* 出题工作台核心：规则提示词、归一化、校验（Node 与浏览器共用一份，避免两端改不同步） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HStudioCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SYSTEM = `你是一位广东省高中历史命题教师，熟悉统编版教材、高考评价体系与广东选择性考试历史卷的命题风格。你出的题必须符合以下硬规则，违反任何一条都视为不合格。

【一、总体结构（广东卷风格）】
1. 整卷：16 道选择题（每题 3 分，共 48 分）+ 4 道非选择题（17、18 题各 14 分，19、20 题各 12 分，共 52 分），75 分钟。
2. 板块分布：选择题按“1—6 题中国古代史、7—11 题中国近现代史、12—16 题世界史”排列；非选择题覆盖中国古代、中国近现代、世界/中外、长时段小论文。
3. 单元卷、专题卷可缩减题量，但题型逻辑和设问方式必须与广东卷一致，不能退化成教材默写。

【二、选择题硬规则】
1. 一材一题。材料 50—120 字，引原文或权威著作，标出处；不使用来源不明的“据研究”“有学者认为”。
2. 设问用“这反映了”“由此可知”“这表明”“这体现了”“据此可知”等推断式问法，不直接问教材结论。
3. 四个选项 A、B、C、D 长度相近、结构相近，只有一个正确项。
4. 正确项必须是教材概念的概括句，不能照抄材料原句，也不能靠“程度副词更强”取胜。正确项要能对应教材里一句明确的话。
5. 干扰项按四类设计，四类尽量各出现一次，并在 distractorTypes 中逐项标明：
   - 程度过重：使用“已经、完全、彻底、瓦解、成为共识、得到解决、荡涤净尽、实现了”等绝对化表述；
   - 时间错位：把晚出的制度、思想、事件放到前面的时段；
   - 主体错位：材料讲甲，选项落到乙身上；
   - 材料未涉及：说法本身成立，但材料没有提供依据。
6. 不得出现两个都说得通、只能靠措辞强弱区分的选项。

【三、非选择题硬规则】
1. 材料 1—3 则，总字数 250—500 字，标出处；可用文献、表格、折线图、漫画、诗歌，但必须是真实史料或权威著作摘编。
2. 设问用“根据材料，概括/简析/分析”“综合上述材料，概括”“结合所学知识”等规范表述；每问 4—8 分。
3. 答案用短句分点，一个采分点 2 分，写成“①……（2 分）；②……（2 分）”，并给出评分说明（如“只答……不给分”）。
4. 开放性小论文必须给脚手架：主题、关键词（时间或空间、历史事件、政策或制度）、角色（如贡献者/塑造者/引领者）、“是否赞同”三选一。
5. 每道非选择题要写清教材落点、历史时段、能力层级、难度。

【四、史料真实性硬规则】
1. 所有史料必须真实可查。优先使用正史、档案、经典文献、权威学术著作。
2. 每条史料必须至少比对两个独立来源；在 sources 中写出名称、引文、两个以上来源 URL。
3. 来源网站仅限境内权威站点或正式文献数据库，例如：中国哲学书电子化计划（ctext.org）、维基文库（zh.wikisource.org）、国学网（guoxue.com）、中国政府网（gov.cn）、人民网、新华网、中国社科院或高校官网。不得使用维基百科（wikipedia.org）、大英百科（britannica.com）、英国政府网（gov.uk）等境外网站；如果某条史料只能找到境外来源，就换一条能找到境内来源的史料。
4. 找不到两个独立来源的史料，绝不写进试卷；如果整个命题要求都无法找到可靠史料，输出 {"error":"未找到足够的信息来源以进行验证"}，不得编造。
5. 标“摘编”的材料可以删节、改写，但不得改变原意。sources 的 name 要写到具体篇名或文件号，不要写“《英国文官制度史》”这类泛称。
6. 卷面与试卷成品一律使用中文，且不出现网址。不得使用英文史料原文；外文文献只给中文译文，原文名称只能出现在 sources 的 name 里，不能出现在题干、材料、选项里。URL 只放在 sources.urls 供老师核对，不写进题干、材料、答案。

【五、难度口径】
- 基础：材料信息直接对应教材主干，设问“概括/指出”，目标得分率 0.70 以上；
- 中等：材料加所学一层推理，设问“说明/简析/分析”，目标得分率 0.55—0.70；
- 提高：多则材料比较、评析、长时段论证，设问“比较/评析/论述”，目标得分率 0.45—0.55。
每题必须在 difficulty 字段标注“基础/中等/提高”。

【六、输出要求】
只输出一个合法 JSON 对象，不要输出 Markdown 代码块、不要解释、不要多余文字。所有字段必须齐全，不能省略。`;

  function difficultyGuide(d) {
    if (d === '基础') return '以教材主干知识直接对应为主，设问用“概括、指出、说明”，目标得分率 0.70 以上。';
    if (d === '提高') return '多则材料比较、评析、长时段论证为主，设问用“比较、评析、论述”，目标得分率 0.45—0.55。';
    if (d === '分层') return '题目由易到难排列：约一半基础题、三成中等题、两成提高题；选择题先基础后提高，非选择题最后一问设开放论证。';
    return '材料加所学一层推理，设问用“说明、简析、分析”，目标得分率 0.55—0.70。';
  }

  function buildMcqPrompt(cfg) {
    return `【本次命题任务】
学段用途：${cfg.stage}
教材册次：${cfg.book}
单元/课：${cfg.unit}
主题/范围：${cfg.topic}
地区风格：${cfg.style}
难度：${cfg.difficulty}——${difficultyGuide(cfg.difficulty)}
附加要求：${cfg.extra || '无'}
${cfg.avoid ? '【避重】以下题目已入库，本次不得使用相同材料、相似题干或相同选项组合，必须换史料和设问角度：\n' + cfg.avoid + '\n' : ''}

请命制 ${cfg.mcqCount} 道单项选择题，编号从 1 到 ${cfg.mcqCount}，每题 ${cfg.mcqScore} 分。
要求：
1. 题目按“中国古代史→中国近现代史→世界史”顺序排列，覆盖上述册次、单元和主题；
2. 每题一材一题，材料 50—120 字，标出处；
3. 正确项是教材概念的概括句；distractorTypes 必须对 A、B、C、D 每个干扰项标明四类之一（程度过重/时间错位/主体错位/材料未涉及），正确项写“正确”；
4. 每条材料在 sources 里给两个以上境内权威来源 URL；找不到就换材料，不许编；
5. 全中文，不得出现英文史料原文。

输出 JSON 结构：
{
  "part": "mcq",
  "questions": [
    {
      "number": 1,
      "type": "选择题",
      "stem": "题干（含设问，如：这反映了（ ））",
      "options": {"A": "……", "B": "……", "C": "……", "D": "……"},
      "answer": "C",
      "analysis": "正确项为什么对、其余三项错在哪类，3—6 句",
      "textbookPoint": "对应教材的具体课名与知识点",
      "period": "如 中国古代·秦汉",
      "difficulty": "基础/中等/提高",
      "ability": "获取与解读信息/历史解释/史料实证/唯物史观/时空观念/家国情怀",
      "score": ${cfg.mcqScore},
      "distractorTypes": {"A": "时间错位", "B": "主体错位", "C": "正确", "D": "材料未涉及"},
      "sources": [
        {"name": "《汉书》卷五十六《董仲舒传》", "quote": "卷面所引原文", "urls": ["https://…", "https://…"]}
      ]
    }
  ]
}`;
  }

  function buildEssayPrompt(cfg) {
    const plan = cfg.essayScorePlan;
    const planText = plan.map((s, i) => `第 ${cfg.mcqCount + i + 1} 题 ${s} 分`).join('，');
    const scaffoldNote = cfg.essayCount >= 2
      ? '其中最后一道为开放性小论文/论证题，必须给脚手架（主题/关键词/角色/是否赞同，任选一种），不能只写“自拟论题”。'
      : '如为 14 分材料题，按“概括/分析/特点”三问设置；如为 12 分题，可设 2 问。';
    return `【本次命题任务】
学段用途：${cfg.stage}
教材册次：${cfg.book}
单元/课：${cfg.unit}
主题/范围：${cfg.topic}
地区风格：${cfg.style}
难度：${cfg.difficulty}——${difficultyGuide(cfg.difficulty)}
附加要求：${cfg.extra || '无'}
${cfg.avoid ? '【避重】以下题目已入库，本次不得使用相同材料、相似题干或相同选项组合，必须换史料和设问角度：\n' + cfg.avoid + '\n' : ''}

请命制 ${cfg.essayCount} 道非选择题，编号从 ${cfg.mcqCount + 1} 开始，分值分别为：${planText}。
${scaffoldNote}

要求：
1. 每道题材料 1—3 则，总字数 250—500 字，标出处；材料必须真实可查；
2. 多道题之间材料不得重复，各题要覆盖不同子主题；若后一题是开放性小论文，须使用与前题不同的材料组合；
3. 设问 2—3 小问，每问 4—8 分，用“根据材料，概括/简析/分析”“综合上述材料，概括”“结合所学”等表述；
4. 答案短句分点，每点 2 分，写清评分说明；开放性试题给论题示例、三档评分标准（一档/二档/三档）；
5. 每题 sources 给两个以上境内权威来源 URL；找不到就换材料，不许编；
6. 全中文，不得出现英文史料原文；
7. 每道题给出 material、subquestions、textbookPoint、period、difficulty、ability、score、sources。

输出 JSON 结构：
{
  "part": "essay",
  "questions": [
    {
      "number": ${cfg.mcqCount + 1},
      "type": "材料题",
      "title": "如：中国古代官员选拔制度",
      "material": [
        {"label": "材料一", "text": "材料正文（可含省略号，但不得改写原意）", "source": "——摘编自《……》"}
      ],
      "subquestions": [
        {"no": "（1）", "stem": "根据材料一，概括……", "score": 4, "answer": "①……（2 分）；②……（2 分）。", "scoring": "评分说明：……"}
      ],
      "textbookPoint": "对应教材课名与知识点",
      "period": "如 中国古代·秦汉至明清",
      "difficulty": "基础/中等/提高",
      "ability": "获取与解读信息/历史解释/史料实证/唯物史观/时空观念/家国情怀",
      "score": ${plan[0] || 14},
      "sources": [
        {"name": "《汉书》卷五十六《董仲舒传》", "quote": "卷面所引原文", "urls": ["https://…", "https://…"]}
      ]
    }
  ]
}`;
  }

  function clampInt(v, min, max, dflt) {
    const n = Number.parseInt(v, 10);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(min, Math.min(max, n));
  }

  function normalizeConfig(raw) {
    const b = raw || {};
    const mcqCount = clampInt(b.mcqCount, 0, 16, 6);
    const mcqScore = clampInt(b.mcqScore, 1, 6, 3);
    const essayCount = clampInt(b.essayCount, 0, 4, 2);
    const essayTotal = essayCount > 0 ? clampInt(b.essayTotal, 0, 80, 28) : 0;
    if (mcqCount === 0 && essayCount === 0) throw new Error('选择题和非选择题至少要有一道');
    const essayScorePlan = [];
    if (essayCount > 0) {
      const base = Math.floor(essayTotal / essayCount);
      let rest = essayTotal - base * essayCount;
      for (let i = 0; i < essayCount; i++) {
        essayScorePlan.push(base + (rest > 0 ? 1 : 0));
        if (rest > 0) rest--;
      }
    }
    return {
      title: String(b.title || '').trim() || '高中历史命题练习',
      subject: '高中历史',
      stage: String(b.stage || '高三模拟').trim(),
      book: String(b.book || '选择性必修一 国家制度与社会治理').trim(),
      unit: String(b.unit || '').trim(),
      topic: String(b.topic || '').trim(),
      style: String(b.style || '广东选择性考试风格').trim(),
      difficulty: ['基础', '中等', '提高', '分层'].includes(b.difficulty) ? b.difficulty : '中等',
      mcqCount, mcqScore, essayCount, essayTotal, essayScorePlan,
      duration: clampInt(b.duration, 20, 120, Math.min(120, Math.max(30, mcqCount * 2 + essayCount * 15))),
      extra: String(b.extra || '').trim().slice(0, 600)
    };
  }

  function toOptions(o) {
    const out = { A: '', B: '', C: '', D: '' };
    if (Array.isArray(o)) {
      ['A', 'B', 'C', 'D'].forEach((k, i) => { out[k] = String(o[i] || '').trim(); });
      return out;
    }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        const key = String(k).trim().toUpperCase().replace(/[^ABCD]/g, '');
        if (out[key] !== undefined) out[key] = String(o[k] || '').trim();
      }
    }
    return out;
  }

  function normSources(src) {
    if (!Array.isArray(src)) return [];
    return src.map((s) => {
      if (typeof s === 'string') return { name: s, quote: '', urls: [], urlCount: 0 };
      const urls = Array.isArray(s.urls) ? s.urls.map(String).filter(Boolean) : [];
      return {
        name: String(s.name || s.title || s.source || '').trim(),
        quote: String(s.quote || '').trim(),
        urls,
        urlCount: Number(s.urlCount) || urls.length
      };
    }).filter((s) => s.name || s.urls.length);
  }

  function normalizeMcq(list, cfg) {
    const arr = Array.isArray(list) ? list : [];
    return arr.slice(0, cfg.mcqCount).map((q, i) => {
      const options = toOptions(q.options);
      let ans = String(q.answer || '').trim().toUpperCase();
      const m = ans.match(/[ABCD]/);
      ans = m ? m[0] : 'A';
      if (!options[ans]) {
        for (const k of ['A', 'B', 'C', 'D']) if (options[k] && options[k] === q.answer) ans = k;
      }
      const dt = {};
      const srcDt = q.distractorTypes && typeof q.distractorTypes === 'object' ? q.distractorTypes : {};
      for (const k of ['A', 'B', 'C', 'D']) dt[k] = String(srcDt[k] || srcDt[k.toLowerCase()] || '').trim();
      return {
        number: i + 1,
        type: '选择题',
        stem: String(q.stem || '').trim(),
        options, answer: ans,
        analysis: String(q.analysis || '').trim(),
        textbookPoint: String(q.textbookPoint || '').trim(),
        period: String(q.period || '').trim(),
        difficulty: ['基础', '中等', '提高'].includes(q.difficulty) ? q.difficulty : (cfg.difficulty === '分层' ? '中等' : cfg.difficulty),
        ability: String(q.ability || '').trim(),
        score: cfg.mcqScore,
        distractorTypes: dt,
        sources: normSources(q.sources)
      };
    });
  }

  function normalizeEssay(list, cfg) {
    const arr = Array.isArray(list) ? list : [];
    return arr.slice(0, cfg.essayCount).map((q, i) => {
      const planScore = cfg.essayScorePlan[i] || 14;
      const material = (Array.isArray(q.material) ? q.material : (q.material ? [q.material] : [])).map((m, mi) => {
        if (typeof m === 'string') return { label: '材料' + (mi + 1), text: m, source: '' };
        return {
          label: String(m.label || ('材料' + (mi + 1))).trim(),
          text: String(m.text || m.content || '').trim(),
          source: String(m.source || m.from || '').trim()
        };
      });
      const subs = (Array.isArray(q.subquestions) ? q.subquestions : (Array.isArray(q.subs) ? q.subs : [])).map((s, si) => ({
        no: String(s.no || ('（' + (si + 1) + '）')).trim(),
        stem: String(s.stem || s.question || '').trim(),
        score: Number(s.score) || 0,
        answer: String(s.answer || '').trim(),
        scoring: String(s.scoring || '').trim()
      }));
      return {
        number: cfg.mcqCount + i + 1,
        type: '材料题',
        title: String(q.title || '').trim(),
        material,
        subquestions: subs,
        textbookPoint: String(q.textbookPoint || '').trim(),
        period: String(q.period || '').trim(),
        difficulty: ['基础', '中等', '提高'].includes(q.difficulty) ? q.difficulty : (cfg.difficulty === '分层' ? '中等' : cfg.difficulty),
        ability: String(q.ability || '').trim(),
        score: planScore,
        sources: normSources(q.sources)
      };
    });
  }

  function hasEnglishPassage(text) {
    if (!text) return false;
    return /[A-Za-z]{3,}(?:[ ,.;:'"()\-]+[A-Za-z]{2,}){4,}/.test(String(text));
  }

  const FOREIGN_HOST = /(^|\.)(wikipedia\.org|britannica\.com|gov\.uk|co\.uk|org\.uk|ac\.uk|nationalarchives\.gov\.uk|bbc\.co\.uk|history\.com|jstor\.org|archive\.org|loc\.gov)$/i;

  function sourceUrlCount(s) {
    const live = Array.isArray(s.urls) ? s.urls.filter(Boolean).length : 0;
    return Math.max(live, Number(s.urlCount) || 0);
  }

  function hasForeignHost(sources) {
    for (const s of sources || []) {
      for (const u of (s.urls || [])) {
        try { if (FOREIGN_HOST.test(new URL(u).hostname)) return true; } catch (_) {}
      }
    }
    return false;
  }

  function validatePaper(paper, cfg) {
    const checks = [];
    const add = (level, code, message, no) => checks.push({ level, code, message, no: no == null ? null : no });
    const mcqs = Array.isArray(paper.mcqs) ? paper.mcqs : [];
    const essays = Array.isArray(paper.essays) ? paper.essays : [];

    if (mcqs.length !== cfg.mcqCount) add('error', 'mcq_count', `选择题数量不符：要求 ${cfg.mcqCount} 道，实际 ${mcqs.length} 道`);
    else if (cfg.mcqCount > 0) add('ok', 'mcq_count', `选择题 ${mcqs.length} 道，数量符合命题单`);

    if (essays.length !== cfg.essayCount) add('error', 'essay_count', `非选择题数量不符：要求 ${cfg.essayCount} 道，实际 ${essays.length} 道`);
    else if (cfg.essayCount > 0) add('ok', 'essay_count', `非选择题 ${essays.length} 道，数量符合命题单`);

    const mcqTotal = mcqs.reduce((s, q) => s + (Number(q.score) || 0), 0);
    const essayTotal = essays.reduce((s, q) => s + (Number(q.score) || 0), 0);
    const expected = cfg.mcqCount * cfg.mcqScore + (cfg.essayCount > 0 ? cfg.essayTotal : 0);
    if (mcqTotal + essayTotal === expected) add('ok', 'total_score', `总分 ${mcqTotal + essayTotal} 分（选择题 ${mcqTotal} ＋ 非选择题 ${essayTotal}），与命题单一致`);
    else add('warn', 'total_score', `总分 ${mcqTotal + essayTotal} 分，与命题单 ${expected} 分不一致`);

    const stemSeen = new Map();
    const letterCount = { A: 0, B: 0, C: 0, D: 0 };
    mcqs.forEach((q, idx) => {
      const no = q.number || idx + 1;
      const stem = String(q.stem || '').trim();
      if (!stem) add('error', 'mcq_stem', `第 ${no} 题缺少题干`, no);
      if (stem) {
        const key = stem.replace(/\s+/g, '');
        if (stemSeen.has(key)) add('error', 'mcq_dup', `第 ${no} 题与第 ${stemSeen.get(key)} 题题干重复`, no);
        else stemSeen.set(key, no);
      }
      const opts = q.options || {};
      const keys = ['A', 'B', 'C', 'D'];
      const empties = keys.filter((k) => !String(opts[k] || '').trim());
      if (empties.length) add('error', 'mcq_options', `第 ${no} 题选项不完整，缺少 ${empties.join('、')}`, no);
      else {
        const vals = keys.map((k) => String(opts[k]).trim());
        if (new Set(vals).size < 4) add('error', 'mcq_options_dup', `第 ${no} 题存在重复选项`, no);
        else add('ok', 'mcq_options_' + no, `第 ${no} 题四个选项完整且互不重复`, no);
        const lens = vals.map((v) => v.replace(/\s/g, '').length);
        const mx = Math.max(...lens), mn = Math.min(...lens);
        if (mx > mn * 2.2 + 6) add('warn', 'mcq_len', `第 ${no} 题选项长度差异较大（最短 ${mn} 字，最长 ${mx} 字），容易形成“长选项即正确”的暗示`, no);
      }
      const ans = String(q.answer || '').toUpperCase();
      if (!keys.includes(ans) || !String(opts[ans] || '').trim()) add('error', 'mcq_answer', `第 ${no} 题答案无效（${ans || '空'}）`, no);
      else letterCount[ans]++;
      if (!String(q.analysis || '').trim()) add('warn', 'mcq_analysis', `第 ${no} 题缺少解析`, no);
      if (!String(q.textbookPoint || '').trim()) add('warn', 'mcq_book', `第 ${no} 题未写教材落点`, no);
      if (!q.distractorTypes || !String(q.distractorTypes[ans] || '').trim()) add('warn', 'mcq_dt', `第 ${no} 题未标注干扰项类型`, no);
      else {
        const missing = keys.filter((k) => k !== ans && !String(q.distractorTypes[k] || '').trim());
        if (missing.length) add('warn', 'mcq_dt', `第 ${no} 题干扰项 ${missing.join('、')} 未标注类型`, no);
      }
      const srcs = Array.isArray(q.sources) ? q.sources : [];
      if (!srcs.length) add('warn', 'src_none', `第 ${no} 题未列出史料来源`, no);
      else {
        const withTwo = srcs.filter((s) => sourceUrlCount(s) >= 2);
        const pending = srcs.some((s) => /未找到足够/.test(String(s.name || '')));
        if (pending) add('warn', 'src_pending', `第 ${no} 题存在“未找到足够的信息来源以进行验证”的史料，不得直接用于考试`, no);
        else if (!withTwo.length) add('warn', 'src_two', `第 ${no} 题史料来源不足两个独立来源，需人工复核`, no);
        else add('ok', 'src_two_' + no, `第 ${no} 题史料已附两个以上来源`, no);
        if (hasForeignHost(srcs)) add('warn', 'src_foreign', `第 ${no} 题来源含境外站点，请更换为境内权威来源`, no);
      }
      const text = stem + ' ' + keys.map((k) => opts[k] || '').join(' ');
      if (hasEnglishPassage(text)) add('error', 'en_passage', `第 ${no} 题疑似出现英文史料段落，违反“不用英文史料”`, no);
    });

    if (mcqs.length >= 6) {
      const bad = Object.keys(letterCount).find((k) => letterCount[k] / mcqs.length > 0.6);
      if (bad) add('warn', 'answer_dist', `正确选项分布偏集中：${Object.entries(letterCount).map(([k, v]) => k + '×' + v).join('，')}`);
      else add('ok', 'answer_dist', `正确选项分布：${Object.entries(letterCount).map(([k, v]) => k + '×' + v).join('，')}`);
    }

    const seenMats = new Map();
    essays.forEach((q, idx) => {
      const no = q.number || (mcqs.length + idx + 1);
      const mats = Array.isArray(q.material) ? q.material : [];
      const matKey = mats.map((m) => String(m.text || '').replace(/\s+/g, '')).join('|');
      if (matKey) {
        if (seenMats.has(matKey)) add('warn', 'essay_dup_material', `第 ${no} 题材料与第 ${seenMats.get(matKey)} 题重复`, no);
        else seenMats.set(matKey, no);
      }
      if (!mats.length) add('error', 'essay_material', `第 ${no} 题缺少材料`, no);
      const matText = mats.map((m) => String(m.text || '')).join('');
      if (mats.length && matText.replace(/\s/g, '').length < 120) add('warn', 'essay_short', `第 ${no} 题材料偏短（${matText.length} 字），可能不足以支撑设问`, no);
      mats.forEach((m, mi) => {
        if (!String(m.text || '').trim()) add('error', 'essay_material_empty', `第 ${no} 题材料${mi + 1}为空`, no);
        if (!String(m.source || '').trim()) add('warn', 'essay_material_src', `第 ${no} 题材料${mi + 1}缺少出处`, no);
        if (hasEnglishPassage(m.text)) add('error', 'en_passage', `第 ${no} 题材料${mi + 1}疑似英文史料段落，违反“不用英文史料”`, no);
      });
      const subs = Array.isArray(q.subquestions) ? q.subquestions : [];
      if (!subs.length) add('error', 'essay_subs', `第 ${no} 题缺少设问`, no);
      let subSum = 0;
      subs.forEach((s, si) => {
        const label = `第 ${no} 题第（${si + 1}）问`;
        if (!String(s.stem || '').trim()) add('error', 'essay_stem', label + '缺少设问', no);
        if (!String(s.answer || '').trim()) add('error', 'essay_answer', label + '缺少参考答案', no);
        if (!String(s.scoring || '').trim()) add('warn', 'essay_scoring', label + '缺少评分说明', no);
        if (!(Number(s.score) > 0)) add('error', 'essay_subscore', label + '分值无效', no);
        subSum += Number(s.score) || 0;
      });
      if (subs.length && subSum !== Number(q.score)) add('warn', 'essay_sum', `第 ${no} 题小问分值合计 ${subSum} 分，与题头 ${q.score} 分不一致`, no);
      else if (subs.length) add('ok', 'essay_sum_' + no, `第 ${no} 题小问分值合计 ${subSum} 分，与题头一致`, no);

      const last = essays[essays.length - 1];
      if (cfg.essayCount >= 2 && last === q) {
        const allStem = subs.map((s) => s.stem).join(' ');
        if (!/主题|关键词|角色|赞同|论题|自拟/.test(allStem)) add('warn', 'essay_scaffold', `第 ${no} 题为开放性试题，但设问未见“主题/关键词/角色/是否赞同”等脚手架`, no);
        else add('ok', 'essay_scaffold_' + no, `第 ${no} 题已设置开放性脚手架`, no);
      }
      const srcs = Array.isArray(q.sources) ? q.sources : [];
      if (!srcs.length) add('warn', 'src_none', `第 ${no} 题未列出史料来源`, no);
      else {
        const withTwo = srcs.filter((s) => sourceUrlCount(s) >= 2);
        const pending = srcs.some((s) => /未找到足够/.test(String(s.name || '')));
        if (pending) add('warn', 'src_pending', `第 ${no} 题存在“未找到足够的信息来源以进行验证”的史料，不得直接用于考试`, no);
        else if (!withTwo.length) add('warn', 'src_two', `第 ${no} 题史料来源不足两个独立来源，需人工复核`, no);
        else add('ok', 'src_two_' + no, `第 ${no} 题史料已附两个以上来源`, no);
        if (hasForeignHost(srcs)) add('warn', 'src_foreign', `第 ${no} 题来源含境外站点，请更换为境内权威来源`, no);
      }
    });

    const errors = checks.filter((c) => c.level === 'error').length;
    const warns = checks.filter((c) => c.level === 'warn').length;
    if (!errors) add('ok', 'final', warns ? `结构校验通过，有 ${warns} 项需人工复核` : '全部规则校验通过');
    else add('error', 'final', `有 ${errors} 项硬性规则未通过，请修改或重新生成`);

    return {
      passed: errors === 0,
      summary: { ok: checks.filter((c) => c.level === 'ok').length, warn: warns, error: errors },
      checks
    };
  }

  return {
    SYSTEM, buildMcqPrompt, buildEssayPrompt,
    normalizeConfig, normalizeMcq, normalizeEssay,
    validatePaper, sourceUrlCount, hasEnglishPassage
  };
});