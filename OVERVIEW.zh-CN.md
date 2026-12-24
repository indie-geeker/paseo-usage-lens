# Usage Lens

面向 Paseo 的本地 AI 编程用量分析、统一剩余额度监控与首字速度遥测插件。

## 功能介绍

Usage Lens 整合了 Paseo 服务商额度报告、实时回合遥测和本地 CLI 会话日志增量扫描，提供以下能力：

- **统一剩余额度监控**：将 Paseo 返回的各服务商及多模型池额度（如 Antigravity 的 Gemini 与 Claude & GPT、Claude、Codex）统一按短周期优先（5 小时 → 日 → 周 → 月）排序展示。支持剩余/已用百分比切换、均匀消耗基准线、重置倒计时、单服务商手动刷新，以及将常用模型额度窗口钉住到侧边栏 Usage Lens 下方。
- **按模型与日期范围分析**：支持预设与自定义起止日期、独立趋势粒度（分钟/小时/天/周/月）、最多 4 个模型叠加对比、工具 × 模型与项目 × 模型矩阵，以及单次成本与输出速度散点图。
- **首字速度（TTFT）与净吞吐（TPS）**：在 Paseo 活跃对话期间精确记录毫秒级 TTFT、思考模型首正文延迟（TTFAT）、工具耗时与净输出 TPS，并结合历史时间线估算，使用 `实时精确` / `推算` 标签清晰区分口径。
- **Prompt 缓存诊断**：统计缓存命中率、复用倍率、5 分钟与 1 小时缓存写入拆分、估算节省金额，并自动归因缓存骤降原因（空闲超 TTL、切换模型、上下文压缩或前缀变动）。
- **任务级归因树**：按项目、Paseo 工作区、主 Agent、子 Agent 与逐轮瀑布流归因 Token 与费用，支持直接跳转回对应工作区或会话。
- **使用节奏与导出**：提供 365 天活动热力日历、星期 × 24 小时打卡图、近 5 小时滚动燃尽速度、月度预算进度与超额每日提醒、异常波动日检测，以及 Markdown / CSV / JSON 剪贴板导出。

## 工作原理

1. 通过本地 `paseo usage ls --json` CLI 命令读取 daemon 缓存的额度报告（CLI 不可用时回退到 `paseo.providers.listUsage()`），仅在用户点击具体服务商卡片的刷新按钮时执行 `paseo usage inspect --refresh`。
2. 注册 Paseo 生命周期钩子（`agent.turn.before`、`agent.turn.after`、`agent.close.after`）并订阅活跃时间线流，将实时测得的回合速度写入本地 SQLite 数据库。
3. 对已启用的本地 CLI 会话日志（Claude Code、Codex、Antigravity、Pi、Oh My Pi、OpenCode、Muse Code、Codebuddy）进行增量扫描，并结合 daemon 及 `${PASEO_HOME:-~/.paseo}` 中的工作区与 Agent 元数据完成任务归因。

## 环境要求与设置

- 需要 Paseo 0.22.1 及以上版本，daemon 所在环境需运行 Node.js 22.5 及以上版本（用于内置 `node:sqlite`）。
- 开箱即用，无需外部账号、API 密钥或额外构建步骤。
- 可在 **设置 → 插件 → Usage Lens** 中配置界面语言（自动 / 简体中文 / English）、默认日期范围与指标镜头、额度展示口径与侧边栏钉住布局、自定义模型单价或别名、月度预算提醒、归档保留天数、手动历史统计数据清理（支持按时间范围、指定日期或数据源清理、防旧日志重新导入基线与空间回收）、各 CLI 扫描开关，以及输入框微胶囊和工作区角标等可选入口。

## 数据访问、权限与限制

- **本地命令**：无 shell 直接调用本地 `paseo` CLI（`paseo usage ls` 与 `paseo usage inspect --refresh`）读取与手动刷新 daemon 额度报告。
- **文件读取**：读取 `${PASEO_HOME:-~/.paseo}` 下的 Paseo 元数据与时间线数据库（`projects/`、`agents/`、`paseo.db`），以及用户目录下已启用的本地 CLI 日志目录（`~/.claude`、`~/.codex`、`~/.gemini/antigravity-cli`、`~/.pi`、`~/.omp`、`~/.local/share/opencode`、`~/.local/share/muse`、`~/.codebuddy`）。
- **文件写入**：仅在 `${PASEO_HOME:-~/.paseo}/plugin-data/paseo-usage-lens/` 目录内写入 SQLite 统计归档（`usage-lens.db`）和可选费率缓存（`litellm-rates.json`）。
- **网络请求**：唯一的对外网络请求是可选的 24 小时缓存 HTTPS GET，用于拉取 LiteLLM 公开模型定价表（`https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`），可在设置中关闭。提示词、代码、会话日志和凭据均不会离开本地主机。
- **使用限制**：需要手动刷新的额度源（如 Antigravity）在首次刷新前显示为“未检查”状态；由历史日志时间戳推算的速度指标为近似值并标记为 `推算`，可在“首字速度”页签切换为 `仅实时精确` 口径查看。
