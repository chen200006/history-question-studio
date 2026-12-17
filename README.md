# 历史出题系统

> 广东历史命题工作台（question-studio）· 本地站点 + 单文件 HTML 构建
> 仓库名受 GitHub 规则限制只能用 ASCII，中文名「历史出题系统」放在这里与仓库描述里。

## 这是什么

给高中历史老师用的命题工作台：**广东风格命题单 → DeepSeek 生成 → 共享题库查重/避重重试 → 二次复核 → 规则校验 → SQLite 入库 → Word 导出**。
另有一条 `build:single` 管线，把前端打包成一个可以双击打开的单文件 HTML。

核心实现：`server.js`（Express 服务）、`services/`（pipeline 生成流水线、queue 并发闸门、bank 查重、verify 复核、core/validate 规则校验、deepseek 调用、export 导出）、`public/`（前端）、`scripts/`（构建与导出）。

## 下载（单文件版，推荐）

不需要装 Node，直接下载就用：

**https://github.com/chen200006/history-question-studio/releases/download/v1.0.0/history-question-studio-standalone-v1.0.0.zip**

解压得到 `广东历史命题工作台.html`（277 KB，单文件，内联全部样式与脚本，无外链依赖），双击用浏览器打开即可。DeepSeek Key 在页面内填写，数据存在浏览器 localStorage。需要走服务端流水线（查重/复核/规则校验/入库）就 clone 本仓库，按下面「运行」章节启动。

## 运行

环境：**Node.js 22+**（用到内置 `node:sqlite`，启动时打印 `ExperimentalWarning` 属正常）。

```bash
npm install
npm start          # 等价于 node server.js
```

打开 <http://localhost:3200>。健康检查：`GET /api/health` 返回 `ok: true` 与队列/题库状态。

### 配置 DeepSeek（有个路径坑，务必看）

`services/deepseek.js` 里 `ROOT = path.join(__dirname, '..', '..')`，所以**配置文件读的是本项目目录的上一级目录里的 `config.json`**，不是项目根目录。两种做法：

1. 把 `config.example.json` 复制到**上一级目录**并改名为 `config.json`，填 `deepseekKey`；
2. 或者直接设环境变量 `DEEPSEEK_KEY`（不填 `config.json` 也能用）。

可选字段：`deepseekUrl`（默认 `https://api.deepseek.com/chat/completions`）、`deepseekModel`（默认 `deepseek-chat`）。
**不要把含真实 Key 的 `config.json` 提交进仓库**；它本来就在上一级目录，不会进本仓库。

### 环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `STUDIO_PORT` | 3200 | 服务端口 |
| `STUDIO_CONCURRENCY` | 4 | 同时调用模型的任务数上限 |
| `STUDIO_MAX_WAITING` | 300 | 排队人数上限，超过直接拒绝 |
| `STUDIO_DUP_THRESHOLD` | 0.82 | 题库查重相似度阈值 |
| `PYTHON` | `python` | Word 导出用的 Python 解释器 |
| `DEEPSEEK_KEY` | — | 无 config.json 时的密钥来源 |

`start.ps1` 是 Windows 一键启动脚本，但它会找**项目上一级**的 `deps/node/node.exe`；没有该目录时会退回系统 `node`。纯命令行用 `npm start` 即可。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务、模型、队列、题库状态 |
| GET | `/api/stats` | 已存卷数、题库、队列统计 |
| POST | `/api/validate` | 规则校验（前端改题后可重验），不调用模型 |
| POST | `/api/generate` | 生成，SSE 进度流；**会真调 DeepSeek、按量计费** |
| GET/POST/DELETE | `/api/sets`、`/api/sets/:id` | 已存命题卷 |
| POST | `/api/export` | 导出 Word |

## 压力测试结论（2026-12-16，零成本范围）

只压**不调用 DeepSeek** 的路径，每个 HTTP 场景跑 3 轮取分布，5 个单元用例全部通过、HTTP 三轮总错误 0：

| 场景 | n / 并发 | QPS 中位 |
|---|---|---|
| GET `/api/health` | 1500 / 50 | 1332.43 |
| GET `/api/stats` | 1000 / 50 | 2975.98 |
| POST `/api/validate` | 600 / 20 | 1583.54 |

队列的**并发上限 4、排队闸门、无饥饿**三条硬判据均按设计生效；`validatePaper` 单次 p50 约 0.05 ms，能检出故意构造的错卷。
详细数字与复现命令见交付物 `历史出题系统-压测报告.md` / `历史出题系统-压测数据.json`。

**边界**：本轮刻意不打 `/api/generate`，因此不能推断生成链路（SSE、查重、二次复核、DeepSeek 429/超时）的吞吐与稳定性；单进程、内存队列，未测多实例与持久层写入争用。

## 已知边界 / 注意

- 生成依赖外部大模型，按量付费；分数与内容需人工复核。
- 数据库是 `data/studio.db`（SQLite，已在 `.gitignore` 中排除），启动时自动建表。
- `scripts/export_docx.py` 导出 Word 需要本机 Python 及相应依赖。
