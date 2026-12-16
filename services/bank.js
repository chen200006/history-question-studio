/**
 * 共享题库查重：中文按字二元组做 64 位 SimHash，加题干精确哈希。
 * 只存哈希，不存题目全文；用于跨老师、跨批次避免高度相似题。
 */
const crypto = require('crypto');

function normalizeText(s) {
  return String(s || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
}

function fnv1a64(str) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = BigInt.asUintN(64, h * 0x100000001b3n);
  }
  return h;
}

function simhash(text) {
  const t = normalizeText(text);
  if (!t) return 0n;
  const features = [];
  if (t.length === 1) features.push(t);
  else for (let i = 0; i < t.length - 1; i++) features.push(t.slice(i, i + 2));
  const v = new Array(64).fill(0);
  for (const f of features) {
    const h = fnv1a64(f);
    for (let b = 0; b < 64; b++) {
      v[b] += ((h >> BigInt(b)) & 1n) ? 1 : -1;
    }
  }
  let out = 0n;
  for (let b = 0; b < 64; b++) if (v[b] > 0) out |= (1n << BigInt(b));
  return out;
}

function hamming(a, b) {
  let x = a ^ b;
  let c = 0;
  while (x) { x &= x - 1n; c++; }
  return c;
}

function similarity(a, b) {
  return 1 - hamming(a, b) / 64;
}

function hexToSim(h) {
  try { return BigInt('0x' + h); } catch (_) { return 0n; }
}

function questionText(q, kind) {
  if (kind === 'mcq') {
    const o = q.options || {};
    return [q.stem, o.A, o.B, o.C, o.D].join(' ');
  }
  return (q.material || []).map((m) => m.text || '').join(' ') + ' ' +
    (q.subquestions || []).map((s) => s.stem || '').join(' ');
}

function previewOf(q, kind) {
  const s = kind === 'mcq' ? String(q.stem || '') : String((q.material || []).map((m) => m.text || '').join('') || q.title || '');
  return s.replace(/\s+/g, ' ').slice(0, 70);
}

function createBank(db, opts) {
  const threshold = (opts && opts.threshold) || Number(process.env.STUDIO_DUP_THRESHOLD) || 0.82;
  db.exec(`
    CREATE TABLE IF NOT EXISTS question_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      stem_hash TEXT NOT NULL,
      simhash TEXT NOT NULL,
      textbook_point TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bank_kind_hash ON question_bank(kind, stem_hash);
  `);

  const findExact = db.prepare('SELECT id FROM question_bank WHERE kind = ? AND stem_hash = ? LIMIT 1');
  const listByKind = db.prepare('SELECT simhash FROM question_bank WHERE kind = ? ORDER BY id DESC LIMIT 8000');
  const insert = db.prepare('INSERT INTO question_bank (kind, stem_hash, simhash, textbook_point, created_at) VALUES (?, ?, ?, ?, ?)');
  const countAll = db.prepare('SELECT COUNT(*) AS n FROM question_bank');

  function findDuplicates(paper) {
    const hits = [];
    for (const kind of ['mcq', 'essay']) {
      const list = kind === 'mcq' ? (paper.mcqs || []) : (paper.essays || []);
      if (!list.length) continue;
      const rows = listByKind.all(kind).map((r) => hexToSim(r.simhash));
      for (const q of list) {
        const text = questionText(q, kind);
        const norm = normalizeText(text);
        if (!norm) continue;
        const hash = crypto.createHash('sha1').update(norm).digest('hex').slice(0, 20);
        let best = 0;
        if (findExact.get(kind, hash)) best = 1;
        if (best < 1 && rows.length) {
          const h = simhash(text);
          for (const r of rows) {
            const s = similarity(h, r);
            if (s > best) best = s;
            if (best >= 0.99) break;
          }
        }
        if (best >= threshold) {
          hits.push({
            kind,
            number: q.number,
            similarity: Math.round(best * 1000) / 1000,
            preview: previewOf(q, kind)
          });
        }
      }
    }
    return hits;
  }

  function addPaper(paper, limit) {
    let added = 0;
    const max = limit || 80;
    for (const kind of ['mcq', 'essay']) {
      const list = kind === 'mcq' ? (paper.mcqs || []) : (paper.essays || []);
      for (const q of list) {
        if (added >= max) return added;
        const text = questionText(q, kind);
        const norm = normalizeText(text);
        if (!norm) continue;
        const hash = crypto.createHash('sha1').update(norm).digest('hex').slice(0, 20);
        insert.run(kind, hash, simhash(text).toString(16).padStart(16, '0'), String(q.textbookPoint || '').slice(0, 120), new Date().toISOString());
        added++;
      }
    }
    return added;
  }

  function stats() {
    const row = countAll.get();
    return { questions: row ? Number(row.n) : 0, threshold };
  }

  return { findDuplicates, addPaper, stats, threshold };
}

module.exports = { createBank, simhash, similarity, normalizeText };