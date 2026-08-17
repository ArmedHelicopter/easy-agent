# Card 0002 — 2026-08-17

## 覆盖问题
P1 / P2 / P6 / P8

## 本段做了什么
- 删掉 `bio-tools-expert`（1017 skill 万能组）
- 重写本机 expert：docking / drug-discovery / genomics / scrna / neuroscience / academic-search / lab-automation，去掉万能 `scientific`
- `.gitignore` 改为仍忽略 `.easy-agent` 技能库，但追踪 `agents/`
- 玩具 25 工具模拟器挪到 `tests/unit/docking-gating-simulator.test.ts`
- 新的 `tests/integration/docking-gating.test.ts` 走生产 `loadSkillsFromDir` + `inspectScientificFile` + `getGatedSkills`，15 任务
- `real-scientific-execution` 改为 `createEmptyScientificState` / `noteArtifact` / `addPipelineState`
- overlay：Vina 可旋转键上限、共价排除 noncovalent、MM-GBSA 需要 `docked_poses`

## 改动文件
- `.gitignore`、`.easy-agent/agents/*.md`
- `docs/examples/agents/*`
- `tests/integration/docking-gating.test.ts`（生产）
- `tests/unit/docking-gating-simulator.test.ts`（原模拟器）
- `tests/integration/real-scientific-execution.test.ts`
- `src/services/skills/overlays/contracts-docking.yaml`

## 验证
- `npx tsx --test tests/integration/docking-gating.test.ts` → pass（15/15）
- `tests/integration/real-scientific-execution.test.ts` → pass
- `tests/integration/bio-expert-benchmark.test.ts` → 9 agents，无 bio-tools-expert
- `npx tsc --noEmit` → pass
- `npm test` → 253 pass

## 未完成
- 无（上一张卡列出的三项均已做）

## 决策与坑
- 生产 15 任务只用 fixture 里真实存在的 skill 名，不再假装有 Glide/GOLD
- 不要给混合任务设 `taskCategory`，否则 fpocket 会被 category 误杀
- DiffDock overlay 接受 pdbqt，否则高柔性 PDBQT 任务没有 gold

## 下一刀
- 无必须项。若继续：把更多 docking 社区 skill 补进 overlay
