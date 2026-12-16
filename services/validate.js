/* 兼容入口：校验逻辑统一放在 services/core.js，Node 与单文件版共用 */
const core = require('./core');
module.exports = {
  validatePaper: core.validatePaper,
  hasEnglishPassage: core.hasEnglishPassage
};