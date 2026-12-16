/* 兼容入口：规则提示词统一放在 services/core.js，Node 与单文件版共用 */
const core = require('./core');
module.exports = {
  SYSTEM: core.SYSTEM,
  buildMcqPrompt: core.buildMcqPrompt,
  buildEssayPrompt: core.buildEssayPrompt
};