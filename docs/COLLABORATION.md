# 实验室合作规范

核心运行时以组内协作为主。陌生 PR 请先开 issue 对齐范围。清洗约 1800 张社区 skill 卡是明确欢迎的独立任务，见 [#1](https://github.com/ArmedHelicopter/easy-agent/issues/1)。

## 语言

- 中国人优先用中文写 issue、commit message、pull request 标题和正文。
- 外国人优先用英语。
- 提交说明仍可带 `feat:` / `fix:` / `docs:` 前缀，主语用对应语言。

## 禁止 Agent 给自己署名

Claude Code、ChatGPT、Copilot、Cursor、Grok、Gemini 以及其他 Agent **不得**把自己写进贡献者名单。包括但不限于：

- `CONTRIBUTORS`、`AUTHORS`、all-contributors 徽章、README 贡献者墙
- commit 里的 `Co-authored-by:` 指向上述产品或账号
- PR 描述里把 Agent 列成作者或 reviewer

人可以声明「用了某工具」，工具本身不是 contributor。

## 欢迎认领：清洗社区 skill 卡

本组不在交互会话里烧掉整库 token。若有人愿意做离线批处理，可以写 overlay，不要改社区 `SKILL.md` 正文。验收见对应 GitHub issue。Hit@1 锁死是另一项，可另开，不绑在清洗任务上。

## 分工

| 角色 | 改哪里 | 不要改哪里 |
|---|---|---|
| 路由 / 运行时 | `src/services/skills/`、`src/agents/`、`src/tools/skill*.ts` | 社区 `SKILL.md` 正文 |
| 专家定义 | `.easy-agent/agents/*.md`，并同步 `docs/examples/agents/` | 不要再建 `bio-tools-expert` |
| 科学合约 | `src/services/skills/overlays/` | 不要把合约写进 1800 份社区文件 |
| 组会 / 对外材料 | `docs/talks/` | 不要提交渲染图、`node_modules`、解包 XML |
| 缺陷修复 / 沙箱 / RBAC | 各自模块 | 不要和 skill 路由塞进同一个提交 |

## 目录红线

- `.easy-agent/skills/` 是本机 dump，体积大、来源杂，**永远不进 git**。
- `.easy-agent/settings.json` 和 `.env` 可能有密钥，**不进 git、不贴到 issue / PPT**。
- `.easy-agent/agents/` **要进 git**。改专家定义时同时改 `docs/examples/agents/`。
- `.claude/` 与 `.easy-agent/` 是两套配置，不要互相搬文件。
- `step/` 是教程快照，不要当垃圾清掉。
- `undefined/`、`docs/talks/slides/`、`docs/talks/unpacked/`、`docs/talks/node_modules/` 都是构建或会话垃圾，已 ignore。

## 分支与提交

- 从当前主开发分支拉 `feat/<topic>` 或 `fix/<topic>`。科学路由线在 `feat/ai4s-skill-routing`。
- 一个提交做一件事。路由逻辑不要和 41 缺陷修复、沙箱、RBAC 混在一起。
- 提交说明：中国人用中文，外国人用英语。前缀：
  - `feat(ai4s):` 科学路由 / 门控 / 专家
  - `fix:` 行为修复
  - `docs:` 文档、组会、规范
  - `test:` 只改测试
  - `chore:` 工具链、ignore、脚本
- 推送前至少跑：

```bash
npx tsc --noEmit
npx tsx --test tests/unit/groupOverlay.test.ts tests/unit/skillRouting.test.ts
```

动到对接门控时再跑 `npm run test:docking-gating`。全量 `npm test` 在合并前跑。

## 改科学能力时的约定

1. **不改社区 SKILL.md。** 分组、对照、合约、清洗卡全部走 overlay。
2. **组名是过滤器，不是 prompt 内容。** 专家 `skillGroups` 必须对应加载后真实存在的 `group`。社区 dump 常用仓库名（`omicsclaw`、`adaptyv`）；语义名（`single_cell`）要靠 `groups-semantic.yaml`。
3. **主会话不能直接调科学 skill。** 新专家必须带 `skillGroups`。不要给 `general-purpose` / `Explore` 加 Skill。
4. **容量。** 子 agent 接入默认 ≤50，listing ≤20。差命中率就拆专家，不要把上限改成 80。
5. **数字要能复现。** README / PPT 里的 token、任务数必须来自 `test:skill-budget` 或生产测试。89.2% 模拟器数字不要当生产证据。
6. **长程 AI 会话**每收一个阶段写一张 `docs/progress-cards/NNNN-YYYYMMDD-topic.md`，序号只增不改。

## 组会材料

源文件在 `docs/talks/`。重新出片：

```bash
cd docs/talks
npm install
node build-group-meeting.js
```

只提交 `.pptx`、发言稿、`build-group-meeting.js` 和 `package.json`。

## 代码评审时先看

- 有没有把 `.easy-agent/skills/` 或密钥加进来
- 有没有回头改社区 SKILL.md
- 子 agent 是否仍能摸到组外第 51 个 skill
- 文档数字是否和刚跑过的测试一致
