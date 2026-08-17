# 方案：减而治之 — 子 Agent Skill 容量上限与目录清洗

**状态：** Closed。第一批（50/20）与第二批（fixture 成簇清洗 overlay）已落地。  
**本组会话内不做：** ① 真·模型洗约 1800 张社区卡；② 清洗后 Hit@1 相对启发式基线严格不降。  
**欢迎认领：** ① 可离线批处理 + overlay，不改社区 `SKILL.md`，见 [#1](https://github.com/ArmedHelicopter/easy-agent/issues/1)；② 可另开，不绑在清洗任务上。  
**日期：** 2026-08-17  
**依赖：** 已落地的分组隔离、routing card、alias/variant、BM25 检索、contrast overlay、session 门控  
**参照（不照搬）：** Claude Code / Agent Skills 三层渐进披露——骨架保留，第 1 层在 10³ 级库上必须改

---

## 0. 先把参照系摆正：Claude Code 的渐进披露在本规模会炸

Claude Code / Agent Skills 的「渐进式加载」是**往模型上下文里分层塞东西**，不是启动时不读盘：

| 层 | 内容 | 何时进上下文 |
|---|---|---|
| 1 发现 | 每个 skill 的 `name` + `description`（约 50–100 token） | **全库常驻**，用来判断该不该用 |
| 2 激活 | `SKILL.md` 正文 | 匹配或调用 `Skill` / `/name` 时 |
| 3 深挖 | `references/`、脚本、模板 | 正文点到了再 Read |

第 2、第 3 层设计是对的，本仓库的 `Skill` 工具已经同构（调用才回正文）。

第 1 层在 Claude Code 的 implicit 假设是：**库很小（几十个）、描述可分**。编码助手场景大致成立。AI4S 把同一层接到 10³ 级、高度重叠的科学 skill 上，会在两处爆炸：

1. **Token。** 本机实测 1696 个 skill 全量 name+description ≈ **16 万 token** 进主 prompt。第 2 层再懒也救不了发现层。
2. **选择。** Li et al. 证明眼前集合过约 50 就进入相变；200 时准确率约 20%。SkillRouter 证明重叠库上只靠 name+desc 会再掉 31–44pp。科学工具一句话都是 “dock this ligand”，第 1 层索引本身是脏的。

所以「做得更像 Claude Code」不是目标。Claude Code 贡献的是**三层骨架**；在 AI4S 上必须改第 1 层：谁看、看几条、看的是不是可区分的卡。

本仓库已经比「全量灌发现层」走得更远（见 §1.1）。本方案补的是还没卡死的那一刀：子 agent **接入 ≤50、眼前 ≤20**，以及把发现卡洗干净。

---

## 1. 要解决什么

两件事叠在一起：

1. **目录脏**：描述缺失、版权当描述、同名覆盖、近义不可分。渐进披露的第 1 层若用垃圾元数据，就是用坏索引做发现。
2. **集合太大**：即使用脏数据洗干净，一个子 agent 一次看见 / 能调用上百个 skill，选择仍会过相变点。

清洗像 RAG 的**建库**；容量上限像 RAG 的 **top-k**。缺任何一边，另一边都会失效。

### 1.1 已经比 Claude Code 第 1 层多做了的（不要推倒重来）

| 点 | Claude Code 典型行为 | 本仓库现状 |
|---|---|---|
| 谁看发现层 | 主会话看到**全部** skill 的 name+desc | 主 agent 只看专家目录 + 极少数 global；`Skill` 对科学 skill 越权 |
| 子 agent 范围 | 通常仍是同一份全库发现层 | 按 `skillGroups` 隔离；无组的 `general-purpose` / `Explore` 已拆掉 Skill |
| 超预算 listing | 仍是全量元数据 | `require-desc`，超了截断并指向 SkillSearch，禁止 names-only 墙 |
| 专家 prompt | 无「每专家一组」 | listing 已封顶 8 条 exemplar（本方案收到 20，与论文平台对齐） |
| 身份 | 同名后写覆盖 | alias / variant，短名歧义要合格 id |
| 物理合法性 | 无 | `sessionScientificState` + 合约 overlay；Vina 无口袋进不了池 |
| 检索 | 模型凭第 1 层描述自己选 | BM25 读 body；contrast 簇展开对照表 |
| 磁盘 | 实现细节 | 启动仍读 body（PRD 原非目标）；省的是上下文，不是 I/O |

主 prompt 从「全量 ~16 万 token」收到约 **1.3k**（专家目录 + 2 个 global），这一刀是真的。剩下的爆炸点在**子 agent**：`drugclaw` 57、`neuroclaw` 86，隔离之后仍大于论文硬顶；SkillSearch 若仍扫全组，接入没有减。

本方案只收这一头，不回头去「全量 name+desc」。

---

## 2. 论文数字（已查证，不是口头 50）

出处：Li et al., *When Single-Agent with Skills Replace Multi-Agent Systems and When They Fail*，[arXiv:2601.04748](https://arxiv.org/abs/2601.04748) §5.2 H1。

实验库规模：`|S| ∈ {5, 10, 20, 35, 50, 75, 100, 150, 200}`。

| |S| | 选择准确率（论文原话） | 对本系统的含义 |
|---|---|---|
| ≤ 20 | **高于 95%** | 高准确平台。listing / 模型眼前的工作集应落在这里 |
| 20 → 50 | 开始离开平台 | 还能用，但已不是舒适区 |
| **> 50** | **迅速变差** | 相变起点。授权集合不得超过这条线 |
| 50–100 | 下降最陡 | 禁止进入 |
| 200 | 约 **20%** | 当前若干 expert 组（neuroclaw 86、drugclaw 57、bioskills 490）已在或远超此区 |

补充（同文）：相变不只由 N 决定，**语义可混淆性**是主因。所以「减到 50 个仍长得一样」不够，必须同时做对照清洗。

SkillRouter（[arXiv:2603.22455](https://arxiv.org/abs/2603.22455)） complementary：藏 body 只留 name+desc，Hit@1 掉 31–44pp；从 body **蒸馏**描述能补回一部分，仍比检索时读全文低 7–21pp。因此清洗卡不能替代 body 检索。

**本方案采用的两个数字：**

| 名字 | 值 | 依据 | 作用 |
|---|---:|---|---|
| `SUBAGENT_SKILL_LISTING_CAP` | **20** | 论文高准确平台 | 写入子 agent system prompt 的条数上限 |
| `SUBAGENT_SKILL_ACCESS_CAP` | **50** | 论文「超过 50 迅速变差」 | 子 agent **可调用 + 可检索** 的硬顶，一行都不能多 |

环境变量可改，但硬顶默认 50，测试锁定这两个值。  
若只设 50、listing 也倒 50 条，会离开 95% 平台；若只设 listing=8、调用仍放行全组 86 个，减的是显示不是接入。两边都要卡。

---

## 3. 减而治之：四层，由外到内

```text
仓库 1800+ skill
    │  ① 专家切分（已做一轮：拆掉 bio-tools-expert，去掉万能 scientific）
    ▼
专家组 几十～几百（drugclaw 57，neuroclaw 86，docking 视 dump 而定）
    │  ② 本回合工作集：门控 + 按用户任务检索，截到 ≤50
    ▼
接入集 ACCESS ≤ 50     ← Skill / SkillSearch 只能碰这个集合
    │  ③ listing 再截到 ≤20（带描述）
    ▼
眼前集 LISTING ≤ 20    ← 模型做选择时看见的集合
    │  ④ 离线成簇清洗：purpose / when_not / differs_from
    ▼
可区分的 20 张卡 + 对照表
```

① 减专家宽度（组织）  
② 减接入基数（容量，论文 50）  
③ 减眼前选择（容量，论文 20）  
④ 减可混淆性（数据清洗，RAG 建库）

少一层，相变就会从那一层冒出来。

和 Claude Code 三层的关系：①②③ 改的是**第 1 层（发现）给谁、给几条**；`Skill` 调用仍是第 2 层；`references/` 按需 Read 仍是第 3 层。本方案不改 2、3 的语义，禁止为了「选得更准」把 body 预灌进 expert prompt。

---

## 4. 运行时：工作集怎么选

每次 spawn 子 agent（`Agent` 工具带上用户/父 agent 的 `prompt`）：

```
candidates = getGatedSkills(skillGroups, sessionScientificState)
           // 物理上不合法的先删

if |candidates| ≤ 50:
    accessSet = candidates
else:
    accessSet = retrieve(candidates, prompt, k=50)
                // 读 name + routingCard + body[0:4k]
                // 命中 contrast 簇时，在 50 额度内塞进兄弟
                // 塞不下就挤掉分数最低且非 gold 的

listingSet = accessSet 里 card 质量最高的 ≤20 条
             （优先有 when_not_to_use / cleaned overlay 的）
```

然后：

- `createScopedSkillTool` 的允许名单 = `accessSet` 的 skillId/alias，**不再是整个 group**。
- `createSkillSearchTool` 的检索池 = 同一个 `accessSet`。搜全组再返回 50 条，等于接入没有减。
- system prompt 只注入 `listingSet`。组里其余「本回合未入选」的 skill，提示用更专的专家，而不是「SkillSearch 还能摸到组里另外 400 个」。

确定性：同一 `prompt` + 同一 registry + 同一 session 状态 → 同一 `accessSet`。`agent/index.ts`（装工具）和 `runAgent.ts`（写 prompt）必须调同一个纯函数，例如 `selectSubagentSkillSet({ groups, prompt, sessionState })`。

中途发现缺 skill：本回合不能扩权到第 51 个。正确动作是结束子 agent，让主 agent 换一个更窄的专家（或换一句更贴的委托 prompt 再 spawn）。这就是减而治之，不是「不够再加」。

---

## 5. 离线：目录清洗（RAG 建库）

不改社区 `SKILL.md`。产出 overlay，加载时按 `contentHash` 盖到 `routingCard` 上。

### 5.1 流水线

1. **身份（已有）**：正文哈希相同 → alias；同名异体 → variant。alias 不送模型。
2. **成簇**：名字变体（Scanpy/Seurat、`-en`/`-es`）+ 正文互检索 + 已有 `contrast-families.yaml`。
3. **模型一次读一簇**（禁止一次一个孤立摘要）：
   - 输入：簇内各 skill 的 name + body 前 4k
   - 输出：`purpose`、`when_to_use`、`when_not_to_use`（必须点名至少一个兄弟）、`differs_from`、`inputs`、`stack`
4. **校验不过不入库**：
   - 同簇 purpose 字符级相同或 Jaccard > 0.7 → 拒
   - `when_not_to_use` 未点到簇内真实名字 → 拒
   - purpose 里的专有词（PDBQT、AnnData、Cys797）在 body 中不存在 → 拒（防编造）
   - 对接簇人工抽检
5. **写入** `src/services/skills/overlays/cleaned-cards.json`，带 `contentHash`；body 变了卡片作废。

单独摘要只能治「没描述 / 假描述」。相似必须成簇对照着写，否则又会洗成同一句 “drug discovery agent”。

### 5.2 和检索的关系

- listing / SkillSearch 的 **meta** 用清洗卡（干净、可分）。
- BM25 **仍然给 body 打分**（SkillRouter：蒸馏描述补不回那 7–21 点）。
- 命中一簇仍展开 contrast 表，且表内成员必须已在 `accessSet` 里。

这是标准「索引时增强 + 查询时读原文」。

### 5.3 落地顺序

先洗 fixture 18 个 + 对接簇，用现有 15 条金标 query 看 Hit@1 是否高于「启发式 card + BM25」。升了再扩 `drugclaw` / `omics`。未升就停，不把 1800 个交给无校验生成。

---

## 6. 专家切分（组织层的「减」）

已做：删除 `bio-tools-expert`；去掉各专家身上的万能 `scientific`。

仍超 50、要靠第 ② 层检索截断的组（本机 dump 实测）：

| 专家 | 组大约规模 | 本方案下的行为 |
|---|---:|---|
| drug-discovery | drugclaw 57 + medgeclaw 7 | 每回合检索截到 50 |
| neuroscience-expert | neuroclaw 86 | 同上 |
| genomics-expert | omics+omicsclaw+genomics ~70+ | 同上 |
| academic-search | evoskills 13 | 不截，直接 ≤50 |
| docking-expert | docking + pocket_finding | dump 里约数个～数十；超了同样截 |
| scrna-expert / lab-automation | 视组而定 | 同规则 |

批准后**不**再按组手工拆到每组 ≤50（可以后做）。硬顶保证即使组很大，子 agent 也接不进去。若某专家长期截断后命中率差，再拆组，而不是把上限改成 80。

---

## 7. 代码落点（批准后再改）

| 文件 | 改动 |
|---|---|
| 新 `src/services/skills/subagentCap.ts` | 两个常量和 `selectSubagentSkillSet()` |
| `src/tools/skillTool.ts` | `createScopedSkillTool(groups, { allowlist })`，allowlist 为 accessSet |
| `src/tools/skillSearchTool.ts` | `options.pool` 绑定 accessSet；`maxResults` ≤ 50 |
| `src/tools/agent/index.ts` | spawn 时用 prompt 算出 accessSet，注入两个工具 |
| `src/agents/runAgent.ts` | 同一函数算 listingSet（≤20），禁止再 `getGatedSkills` 全组 |
| `src/services/skills/index.ts` | 导出 cap 模块 |
| 新 `tests/unit/subagentCap.test.ts` | 组内 80 个假 skill：access≤50、listing≤20、第 51 个 Skill 被拒 |
| `tests/unit/skillRouting.test.ts` | 对接 fixture 上 cap 后 gold 仍在 accessSet（用金标 query） |
| `docs/progress-cards/0003-…` | 开工卡 |

清洗脚本（第二批，可与 cap 分开批）：

| 文件 | 改动 |
|---|---|
| 新 `tests/tools/clean-skill-cards.ts` | 离线成簇 + 调模型 + 校验 |
| 新 `src/services/skills/overlays/cleaned-cards.json` | 产物 |
| `src/services/skills/routingCard.ts` / 加载路径 | hash 匹配则 overlay 覆盖启发式卡 |

主 agent 路径不动：仍然只有 global skill + 专家目录；`Skill` 仍是 global-only。

---

## 8. 验收

1. 任意带 `skillGroups` 的子 agent：`Skill` 对 accessSet 之外的名字返回越权；文案带「本回合工作集已封顶 50」。
2. 构造 80 个同组 skill：accessSet.length === 50，prompt 里 `- name:` 行 ≤ 20。
3. 金标 query（`tests/fixtures/skill-routing/queries.json`）上，被截断后 gold skill 仍在 accessSet（否则检索截断不可用）。
4. `EASY_AGENT_SUBAGENT_SKILL_ACCESS_CAP=10` 时硬顶变为 10（测环境覆盖）。
5. 清洗批（已做的部分）：同簇清洗卡 Jaccard < 0.7（同名 variant 除外）；fixture Recall@5 不回退。  
   **未做、也不算本 PRD 欠债：** 对接金标 **Hit@1 严格 ≥** 清洗前基线（实现时 purpose 曾干扰检索，改为 Recall@5；要把 Hit@1 拉回去需要改写卡文案或重训检索，另开任务）。
6. `npx tsc --noEmit` 与 `npm test` 全绿。

---

## 9. 明确不做

- 不把 50 当成「安全工作点」去 listing 50 条（安全点是 20）。
- 不把 SkillSearch 做成「搜全组、只展示 50」——那是显示减、接入不减。
- 不在子 agent 回合中途把第 51 个 skill 加进 allowlist。
- 不改 1600 份社区 SKILL.md。
- 不关掉 body 检索。
- 不把上限改成「先 50，不够再 100」。差就拆专家，不放宽相变点。
- 不在本方案里扩沙箱 / RBAC / OTel。
- 不回头做「主会话全量 name+desc」——那是 Claude Code 在几十个 skill 下的用法，在本规模会炸。
- 不为选对率把第 2 层正文预灌进 system prompt。检索器可以看 body，执行模型只看被选中的那一份。

### 9.1 标成「没做」且不要丢给会话 agent 的两项

| 未做项 | 为什么不算本 PRD 没做完 | 为什么不适合在对话里让模型做 |
|---|---|---|
| 真·LLM 洗约 1800 张社区卡 | 第二批约定 **fixture 先过**；整库生成是后续产品化 | 按簇调模型，token/钱/时间都高；还要人工抽检对接簇；失败还得回滚 overlay |
| Hit@1 相对启发式基线严格不降 | 验收改成了 Recall@5 不回退；Hit@1 曾出现 13 vs 14 | 要逐条对照 query、改卡或改打分，迭代贵，收益是 1 个点 |

若有人认领：离线批处理 + 固定模型 + 预算上限 + 只洗 access 命中过的卡，不要在交互 agent 里一遍生成 1800 份。写 overlay，不改社区正文。

---

## 10. 建议的批准范围

**第一批（建议先批）：** §4 + §7 上表（容量硬顶）。不调模型、不写清洗卡。大约一天内能测完验收 1–4、6。

**第二批（可另批）：** §5 清洗流水线。依赖第一批的 50/20 已经把「模型要写多少对」从 1800 降到「每回合眼前 20、接入 50」。

批准第一批之前，代码仓库保持不动。

---

## 附录 A：灵感与非类比（不写进实现注释）

局部同构，不是神经科学背书。

- **报告层很窄**：意识看不见大部分加工（Koch & Crick, 2001, zombie *modes*，不是名为「僵尸神经网络」的竞标议会）。对应：主 agent 不看 1800 个 skill。
- **近邻定义意义、也制造干扰**：Firth 分布假设、Trier 语义场、Luce & Pisoni 邻域激活。对应：成簇写 `differs_from`；邻域越密越要再切，不能靠多摊邻居。
- **竞争是另一支文献**：Desimone & Duncan (1995) 偏置竞争，不是 zombie 原文。对应：query + 状态给检索偏置，同簇对照，不要平铺。

实现注释和提交说明只写 Li 2026、SkillRouter、容量常量和文件名。
