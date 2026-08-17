# Card 0000 — 2026-08-17

## 覆盖问题
P8 / P9

## 本段做了什么
- 计划已批准，分支 `feat/ai4s-skill-routing`
- 开始 Phase 0：评测尺子与进度基建
- 确认 `.easy-agent/` 被 gitignore，全库 1696-skill 测量只作本地脚本，CI 用 `tests/fixtures/skill-routing/`

## 改动文件
- `docs/progress-cards/0000-plan-start.md` — 本卡

## 验证
- 命令：尚未跑产品测试
- 结果：n/a

## 未完成
- Phase 0 其余文件（queries、budget 脚本、基线测试、README 脚注）
- Phase 1–5

## 决策与坑
- CI 不能依赖 `.easy-agent/skills` dump
- 不改 1600+ 社区 SKILL.md

## 下一刀
- 写入 fixture 语料、`queries.json`、`measure-skill-budget`、parser 修复
