# 文档地图

第一次打开这个仓库，先读这一页。详细机制在各自文件里，这里只负责指路。

## 先读哪一份

| 你是谁 | 先读 |
|---|---|
| 实验室同事，要一起改代码 | [COLLABORATION.md](./COLLABORATION.md) |
| 写代码的 AI / 下一次会话 | 仓库根目录 `AGENT.md` |
| 合成生物学导师 / 组会 | [talks/](./talks/) |
| 要接科学 skill / 插件 | [plugin-dev-guide.md](./plugin-dev-guide.md)、[marketplace-ai4s-spec.md](./marketplace-ai4s-spec.md) |
| 要改路由或门控 | [prd-reduce-skill-load.md](./prd-reduce-skill-load.md)、[architecture-scientific-gating.md](./architecture-scientific-gating.md) |

## 目录约定

| 路径 | 放什么 | 不放什么 |
|---|---|---|
| `docs/` | 给人看的规格、架构、合作规范、组会材料 | 社区 skill 正文、本机 dump |
| `docs/examples/agents/` | 专家定义的文档镜像，与 `.easy-agent/agents/` 保持一致 | 运行时 skill 库 |
| `docs/progress-cards/` | 长程会话的阶段卡（只追加，不改历史卡号） | 最终用户文档 |
| `docs/talks/` | 组会 PPT、发言稿、生成脚本 | `node_modules/`、渲染图、解包 XML |
| `.easy-agent/agents/` | **已跟踪**的专家定义（生产加载路径） | settings、密钥 |
| `.easy-agent/skills/` | 本机社区 dump，**不进 git** | 任何密钥或 token |
| `plugins/`、`marketplaces/ai4s/` | 可分发的参考插件 | 本机 1800+ dump |

`progress-cards/` 里 `0003`、`0004` 各有两张，分别来自缺陷修复线和 skill 路由线。不要重编号，在卡里看标题区分。

## 科学路由（当前主线）

主会话只看见专家目录和极少数全局 skill。子 agent 接入 ≤50、眼前 listing ≤20。社区 `SKILL.md` 不改，分组和合约用 overlay：

- `src/services/skills/overlays/groups-semantic.yaml` — 语义分组
- `src/services/skills/overlays/contrast-families.yaml` — 近义对照
- `src/services/skills/overlays/contracts-docking.yaml` — 对接物理合约
- `src/services/skills/overlays/cleaned-cards.json` — fixture 清洗卡

规格正文：

- [prd-reduce-skill-load.md](./prd-reduce-skill-load.md) — 减而治之（50/20 与 fixture 清洗已 Closed；整库 1800 卡欢迎认领 [#1](https://github.com/ArmedHelicopter/easy-agent/issues/1)）
- [prd-expert-group-lazy-skill-loading.md](./prd-expert-group-lazy-skill-loading.md) — 专家组隔离
- [architecture-scientific-gating.md](./architecture-scientific-gating.md) — 物理门控
- [gating-system-api.md](./gating-system-api.md) — 门控 API
- [rfc-plugin-scientific-integration.md](./rfc-plugin-scientific-integration.md) — 插件接入

## 复现命令

```bash
npm run test:skill-budget      # 主会话 / 各专家 listing 尺寸
npm run test:skill-routing     # 检索、对照、越权
npm run test:docking-gating    # 生产路径 15 任务
npm run test:docking-capability # Vina 真跑出 pose（无 vina 则 skip；live 需 EASY_AGENT_LIVE_CAPABILITY=1）
npm run test:real-scientific   # 真实 PDB/SDF/PDBQT 摄入
```

89.2% 搜索空间压缩来自 `tests/unit/docking-gating-simulator.test.ts`，不是生产 registry 的指标。
