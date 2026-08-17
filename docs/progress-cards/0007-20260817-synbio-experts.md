# Card 0007 — 2026-08-17

## 覆盖问题
合成生物学导师能直接碰到的空专家组；组会叙事用的过期数字

## 本段做了什么
- 语义分组 overlay：社区 dump 的 folder group（omicsclaw）盖成 `single_cell`
- 按 frontmatter `id` / 目录名匹配，不只按展示名
- 同时改 `group` 和 `groups`，否则 registry 仍按旧组过滤
- 新增 `protein-design-expert`（adaptyv：RFdiffusion / ProteinMPNN / BindCraft / Boltz）
- README / architecture 标明 89.2% 是模拟器，不是生产路径
- 生产预算复测：scrna 0→14，protein-design 21，main ≈1433 token

## 改动文件
- `src/services/skills/groupOverlay.ts`
- `src/services/skills/overlays/groups-semantic.yaml`
- `src/services/skills/loadSkillsDir.ts` / `index.ts`
- `.easy-agent/agents/protein-design-expert.md`
- `docs/examples/agents/protein-design-expert.md`
- `tests/unit/groupOverlay.test.ts`

## 验证
- `npx tsx --test tests/unit/groupOverlay.test.ts` → 2 pass
- `npx tsx tests/tools/measure-skill-budget.ts` → scrna-expert 14 / protein-design-expert 21

## 未完成
- 真·1800 卡清洗仍是明确 scope 外
- 社区 dump 仍以仓库名为组；overlay 只覆盖了单细胞高频卡

## 下一刀
- 已完成组会 PPT 与发言稿，见 `docs/talks/`
