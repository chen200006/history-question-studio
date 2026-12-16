/**
 * 调用 Python 导出 Word（.docx）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function exportDocx(payload) {
  return new Promise((resolve, reject) => {
    const tag = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const tmpIn = path.join(os.tmpdir(), 'studio-' + tag + '.json');
    const tmpOut = path.join(os.tmpdir(), 'studio-' + tag + '.docx');
    const script = path.join(__dirname, '..', 'scripts', 'export_docx.py');
    try {
      fs.writeFileSync(tmpIn, JSON.stringify(payload), 'utf8');
    } catch (e) {
      return reject(new Error('写入临时文件失败：' + e.message));
    }
    const py = process.env.PYTHON || 'python';
    const child = spawn(py, [script, tmpIn, tmpOut], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => {
      cleanup();
      reject(new Error('无法启动 Python：' + e.message));
    });
    child.on('close', (code) => {
      try {
        if (code === 0 && fs.existsSync(tmpOut)) {
          const buf = fs.readFileSync(tmpOut);
          cleanup();
          resolve(buf);
        } else {
          cleanup();
          reject(new Error('导出 Word 失败：' + (stderr.slice(0, 400) || ('退出码 ' + code))));
        }
      } catch (e) {
        cleanup();
        reject(e);
      }
    });
    function cleanup() {
      try { fs.unlinkSync(tmpIn); } catch (_) {}
      try { fs.unlinkSync(tmpOut); } catch (_) {}
    }
  });
}

module.exports = { exportDocx };