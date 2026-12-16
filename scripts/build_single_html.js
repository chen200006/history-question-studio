/**
 * 打包单文件 HTML：模板 + CSS + 共享核心 + 单文件逻辑 + 示例卷
 * 产物：dist/广东历史命题工作台.html（体积优先，源码仍保持可读可维护）
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

async function minifyJs(code) {
  try {
    const terser = require('terser');
    const out = await terser.minify(code, {
      compress: { passes: 2 },
      mangle: true,
      format: { comments: false }
    });
    if (out && out.code) return out.code;
  } catch (e) {
    console.warn('[build] terser 不可用，回退为仅去注释/空行：', e.message);
  }
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .join('\n');
}

(async () => {
  const tpl = read('public/single.template.html');
  const css = minifyCss(read('public/style.css'));
  const core = read('services/core.js');
  const app = read('public/single-app.js');
  const sample = JSON.stringify(JSON.parse(read('scripts/sample-paper.json'))).replace(/<\//g, '<\\/');

  const js = await minifyJs(core + '\n' + app);
  const html = tpl
    .replace('/*__CSS__*/', () => css)
    .replace('/*__SAMPLE__*/null', () => sample)
    .replace('/*__APP__*/', () => js);

  const dir = path.join(root, 'dist');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, '广东历史命题工作台.html');
  fs.writeFileSync(out, html, 'utf8');
  console.log('built:', out, '|', (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB',
    '| css ' + (Buffer.byteLength(css) / 1024).toFixed(1) + ' KB',
    '| js ' + (Buffer.byteLength(js) / 1024).toFixed(1) + ' KB',
    '| sample ' + (Buffer.byteLength(sample) / 1024).toFixed(1) + ' KB');
})().catch((e) => { console.error(e); process.exit(1); });