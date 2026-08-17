/**
 * 组会 · 5 分钟
 * 当实验室把 1800 个科学工具交给一个语言模型
 *
 * Run:  node build-group-meeting.js
 */
const pptxgen = require("pptxgenjs");

const COLOR = {
  darkBg: "1B2420",
  cream: "F1EDE3",
  beige: "E8DFC8",
  cardCream: "F5EFE2",
  ink: "1B2420",
  body: "3B3F3A",
  muted: "7A7F76",
  mutedLight: "A7A79A",
  forest: "3B5D3A",
  forestDeep: "2C4A2B",
  moss: "7A9A6A",
  terracotta: "C26A33",
  hairline: "C9C4B4",
  hairlineDark: "2A3530",
  subtitleOnDark: "C9C4B4",
  titleOnDark: "EFE9D9",
};

const FONT = {
  head: "Georgia",
  body: "Calibri",
  mono: "Consolas",
};

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE";
pres.title = "当实验室把 1800 个科学工具交给一个语言模型";
pres.author = "Easy Agent / AI4S";
pres.subject = "组会 5 分钟 合成生物学";

const W = 13.333;
const H = 7.5;
const MARGIN_X = 0.85;

function addEyebrow(slide, label, pageStr, onDark = false) {
  const labelColor = onDark ? COLOR.mutedLight : COLOR.muted;
  slide.addText(label, {
    x: MARGIN_X,
    y: 0.42,
    w: 8.2,
    h: 0.32,
    fontFace: FONT.body,
    fontSize: 11,
    color: labelColor,
    charSpacing: 2.5,
    margin: 0,
  });
  slide.addText(pageStr, {
    x: W - MARGIN_X - 2,
    y: 0.42,
    w: 2,
    h: 0.32,
    fontFace: FONT.body,
    fontSize: 11,
    color: labelColor,
    charSpacing: 2,
    align: "right",
    margin: 0,
  });
}

function slide1() {
  const s = pres.addSlide();
  s.background = { color: COLOR.darkBg };
  addEyebrow(s, "组会报告  ·  AI FOR SCIENCE", "01 / 08", true);

  s.addShape(pres.shapes.RECTANGLE, {
    x: MARGIN_X,
    y: 1.45,
    w: 4.35,
    h: 0.42,
    fill: { color: COLOR.darkBg },
    line: { color: COLOR.mutedLight, width: 0.75 },
  });
  s.addText("合成生物学实验室可以用的那一层", {
    x: MARGIN_X,
    y: 1.45,
    w: 4.35,
    h: 0.42,
    fontFace: FONT.body,
    fontSize: 12,
    color: COLOR.subtitleOnDark,
    align: "center",
    valign: "middle",
    margin: 0,
  });

  s.addText("当实验室把 1800 个科学工具交给一个语言模型", {
    x: MARGIN_X,
    y: 2.15,
    w: 11.2,
    h: 1.85,
    fontFace: FONT.head,
    fontSize: 36,
    color: COLOR.titleOnDark,
    valign: "top",
    margin: 0,
  });

  s.addText(
    "眼前工具太多、长得太像。模型会把 Vina 用成 DiffDock，把 AlphaFold 模型当成晶体结构去打分。",
    {
      x: MARGIN_X,
      y: 4.25,
      w: 11.0,
      h: 1.15,
      fontFace: FONT.body,
      fontSize: 16,
      color: COLOR.subtitleOnDark,
      margin: 0,
    },
  );

  s.addShape(pres.shapes.LINE, {
    x: MARGIN_X,
    y: 6.2,
    w: W - 2 * MARGIN_X,
    h: 0,
    line: { color: COLOR.hairlineDark, width: 0.75 },
  });

  const meta = [
    { k: "对象", v: "合成生物学 / 结构生物学导师" },
    { k: "时长", v: "五分钟" },
    { k: "日期", v: "2026-08-17" },
  ];
  meta.forEach((m, i) => {
    const x = MARGIN_X + i * 3.9;
    s.addText(m.k, {
      x,
      y: 6.38,
      w: 3.6,
      h: 0.26,
      fontFace: FONT.body,
      fontSize: 10,
      color: COLOR.mutedLight,
      charSpacing: 2,
      margin: 0,
    });
    s.addText(m.v, {
      x,
      y: 6.66,
      w: 3.6,
      h: 0.3,
      fontFace: FONT.body,
      fontSize: 13,
      bold: true,
      color: COLOR.titleOnDark,
      margin: 0,
    });
  });
}

function slide2() {
  const s = pres.addSlide();
  s.background = { color: COLOR.cream };
  addEyebrow(s, "痛点", "02 / 08");

  s.addText(
    [
      { text: "通用编程助手把实验室工具当成 ", options: { color: COLOR.ink } },
      { text: "又一批代码技能", options: { color: COLOR.forest, italic: true } },
      { text: "。", options: { color: COLOR.ink } },
    ],
    {
      x: MARGIN_X,
      y: 0.95,
      w: 11.6,
      h: 0.85,
      fontFace: FONT.head,
      fontSize: 28,
      margin: 0,
    },
  );

  const stats = [
    { big: "1852", sub: "本机实际加载的科学 skill" },
    { big: "~16万", sub: "全量 name+description 进主会话" },
    { big: ">50", sub: "选择准确率开始塌（Li 2026）" },
  ];
  stats.forEach((st, i) => {
    const x = MARGIN_X + i * 3.95;
    s.addText(st.big, {
      x,
      y: 2.0,
      w: 3.7,
      h: 0.7,
      fontFace: FONT.head,
      fontSize: 36,
      color: COLOR.forest,
      margin: 0,
    });
    s.addText(st.sub, {
      x,
      y: 2.72,
      w: 3.7,
      h: 0.55,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
  });

  const cases = [
    {
      tag: "对接",
      title: "Vina 与 DiffDock 一句话几乎一样",
      body: "没有口袋盒子时跑 Vina，得到的是乱采样，不是结合构象。",
    },
    {
      tag: "结构",
      title: "晶体与 AlphaFold 模型不能互换",
      body: "MM-GBSA 吃预测结构，侧链碰撞会把结合能算成假阳性。",
    },
    {
      tag: "共价",
      title: "奥希替尼打的是 Cys797",
      body: "非共价对接会给出看起来漂亮、物理上无意义的姿态。",
    },
  ];
  cases.forEach((c, i) => {
    const x = MARGIN_X + i * 3.95;
    s.addShape(pres.shapes.RECTANGLE, {
      x,
      y: 3.5,
      w: 3.75,
      h: 3.25,
      fill: { color: COLOR.cardCream },
      line: { color: COLOR.hairline, width: 0.5 },
    });
    s.addText(c.tag, {
      x: x + 0.22,
      y: 3.68,
      w: 3.3,
      h: 0.28,
      fontFace: FONT.body,
      fontSize: 12,
      color: COLOR.terracotta,
      charSpacing: 2,
      margin: 0,
    });
    s.addText(c.title, {
      x: x + 0.22,
      y: 4.05,
      w: 3.3,
      h: 1.05,
      fontFace: FONT.head,
      fontSize: 16,
      color: COLOR.ink,
      margin: 0,
    });
    s.addText(c.body, {
      x: x + 0.22,
      y: 5.2,
      w: 3.3,
      h: 1.3,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
  });
}

function slide3() {
  const s = pres.addSlide();
  s.background = { color: COLOR.beige };
  addEyebrow(s, "竞品", "03 / 08");

  s.addText("相邻工作各解决一块，没有一块同时处理「量大」和「用错会出假结果」。", {
    x: MARGIN_X,
    y: 0.95,
    w: 11.6,
    h: 0.85,
    fontFace: FONT.head,
    fontSize: 24,
    color: COLOR.ink,
    margin: 0,
  });

  const cards = [
    {
      who: "Claude Code / Agent Skills",
      does: "三层渐进披露。第 1 层把每个 skill 的 name+description 常驻上下文。",
      miss: "库到 10³ 量级，发现层先炸。本机全量约 16 万 token。",
    },
    {
      who: "ChemCrow / FutureHouse Phoenix",
      does: "十几个专家化学工具，文献与合成规划做得好。",
      miss: "工具集小、干净。换到 1800 张重叠社区卡，选择问题重新出现。",
    },
    {
      who: "SkillRouter 一类检索器",
      does: "证明只看 name+desc，Hit@1 掉 31–44 个百分点。",
      miss: "检索能找对文件，拦不住「有口袋才能跑 Vina」这种物理约束。",
    },
  ];
  cards.forEach((c, i) => {
    const y = 2.0 + i * 1.65;
    s.addShape(pres.shapes.RECTANGLE, {
      x: MARGIN_X,
      y,
      w: W - 2 * MARGIN_X,
      h: 1.5,
      fill: { color: COLOR.cardCream },
      line: { color: COLOR.hairline, width: 0.5 },
    });
    s.addShape(pres.shapes.RECTANGLE, {
      x: MARGIN_X,
      y,
      w: 0.1,
      h: 1.5,
      fill: { color: i === 2 ? COLOR.terracotta : COLOR.forest },
      line: { color: i === 2 ? COLOR.terracotta : COLOR.forest, width: 0 },
    });
    s.addText(c.who, {
      x: MARGIN_X + 0.35,
      y: y + 0.14,
      w: 11.6,
      h: 0.32,
      fontFace: FONT.head,
      fontSize: 16,
      color: COLOR.ink,
      margin: 0,
    });
    s.addText(c.does, {
      x: MARGIN_X + 0.35,
      y: y + 0.5,
      w: 11.6,
      h: 0.36,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
    s.addText(c.miss, {
      x: MARGIN_X + 0.35,
      y: y + 0.92,
      w: 11.6,
      h: 0.4,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.forestDeep,
      margin: 0,
    });
  });
}

function slide4() {
  const s = pres.addSlide();
  s.background = { color: COLOR.cream };
  addEyebrow(s, "方案", "04 / 08");

  s.addText("主会话只看见专家目录。真正做选择的那一层，只看见经过检索、对照和物理门控的短名单。", {
    x: MARGIN_X,
    y: 0.95,
    w: 11.6,
    h: 0.9,
    fontFace: FONT.head,
    fontSize: 24,
    color: COLOR.ink,
    margin: 0,
  });

  const layers = [
    { n: "01", t: "专家切分", d: "四类专家分开。主会话碰不到 Vina。" },
    { n: "02", t: "接入 ≤50", d: "子 agent 本回合可调用、可检索的硬顶。多出来的本回合不加。" },
    { n: "03", t: "眼前 ≤20", d: "写进 system prompt 的条数。对应论文里 >95% 准确的平台区。" },
    { n: "04", t: "物理门控", d: "读结构文件。条件不齐，Vina 进不了池。" },
  ];
  layers.forEach((L, i) => {
    const x = MARGIN_X + i * 2.95;
    s.addShape(pres.shapes.RECTANGLE, {
      x,
      y: 2.15,
      w: 2.8,
      h: 3.55,
      fill: { color: COLOR.cardCream },
      line: { color: COLOR.hairline, width: 0.5 },
    });
    s.addText(L.n, {
      x: x + 0.2,
      y: 2.35,
      w: 2.4,
      h: 0.4,
      fontFace: FONT.mono,
      fontSize: 16,
      color: COLOR.forest,
      margin: 0,
    });
    s.addText(L.t, {
      x: x + 0.2,
      y: 2.85,
      w: 2.4,
      h: 0.85,
      fontFace: FONT.head,
      fontSize: 20,
      color: COLOR.ink,
      margin: 0,
    });
    s.addText(L.d, {
      x: x + 0.2,
      y: 3.8,
      w: 2.4,
      h: 1.65,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
  });

  s.addShape(pres.shapes.RECTANGLE, {
    x: MARGIN_X,
    y: 5.95,
    w: W - 2 * MARGIN_X,
    h: 1.05,
    fill: { color: COLOR.darkBg },
    line: { color: COLOR.darkBg, width: 0 },
  });
  s.addText(
    "检索器读正文。门控看文件状态。模型只看短名单。组是过滤器，不是把 86 个名字倒进提示词。",
    {
      x: MARGIN_X + 0.35,
      y: 5.95,
      w: W - 2 * MARGIN_X - 0.7,
      h: 1.05,
      fontFace: FONT.head,
      fontSize: 16,
      color: COLOR.titleOnDark,
      italic: true,
      valign: "middle",
      margin: 0,
    },
  );
}

function slide5() {
  const s = pres.addSlide();
  s.background = { color: COLOR.beige };
  addEyebrow(s, "启示", "05 / 08");

  s.addText("两个类比帮助我们想清楚该减哪一层。它们是拓扑同构，不是神经科学背书。", {
    x: MARGIN_X,
    y: 0.95,
    w: 11.6,
    h: 0.85,
    fontFace: FONT.head,
    fontSize: 24,
    color: COLOR.ink,
    margin: 0,
  });

  const cols = [
    {
      k: "报告层很窄",
      src: "Koch & Crick, 2001 · zombie modes",
      t: "意识看不见大部分皮层加工。",
      m: "主 agent 不看 1852 张卡。专家子进程在近邻里竞争，只把结果送上来。",
    },
    {
      k: "近邻定义意义，也制造干扰",
      src: "Firth 1957 · Trier 语义场",
      t: "一个词的意思要看它旁边的词。",
      m: "Scanpy 和 Seurat 必须成对出现。邻域密了就要再切。",
    },
  ];
  cols.forEach((c, i) => {
    const x = MARGIN_X + i * 5.9;
    s.addShape(pres.shapes.LINE, {
      x,
      y: 2.05,
      w: 5.55,
      h: 0,
      line: { color: i === 0 ? COLOR.forest : COLOR.terracotta, width: 2 },
    });
    s.addText(c.k, {
      x,
      y: 2.25,
      w: 5.55,
      h: 0.55,
      fontFace: FONT.head,
      fontSize: 22,
      color: COLOR.ink,
      margin: 0,
    });
    s.addText(c.src, {
      x,
      y: 2.85,
      w: 5.55,
      h: 0.32,
      fontFace: FONT.body,
      fontSize: 13,
      color: COLOR.muted,
      margin: 0,
    });
    s.addText(c.t, {
      x,
      y: 3.35,
      w: 5.55,
      h: 0.7,
      fontFace: FONT.head,
      fontSize: 18,
      italic: true,
      color: COLOR.forestDeep,
      margin: 0,
    });
    s.addText(c.m, {
      x,
      y: 4.2,
      w: 5.55,
      h: 1.4,
      fontFace: FONT.body,
      fontSize: 16,
      color: COLOR.body,
      margin: 0,
    });
  });

  s.addText("竞争偏置来自另一支文献（Desimone & Duncan, 1995）。查询和会话状态给检索加偏置，不要平铺。", {
    x: MARGIN_X,
    y: 6.35,
    w: 11.6,
    h: 0.5,
    fontFace: FONT.body,
    fontSize: 14,
    color: COLOR.muted,
    margin: 0,
  });
}

function slide6() {
  const s = pres.addSlide();
  s.background = { color: COLOR.cream };
  addEyebrow(s, "效果  ·  2026-08-17 本机实测", "06 / 08");

  s.addText("省下来的是上下文，拦下来的是方法论陷阱。", {
    x: MARGIN_X,
    y: 0.95,
    w: 11.6,
    h: 0.7,
    fontFace: FONT.head,
    fontSize: 28,
    color: COLOR.ink,
    margin: 0,
  });

  const nums = [
    { big: "16万 → 1433", sub: "主会话 token（专家目录 + 2 个全局 skill）" },
    { big: "15 / 15", sub: "生产路径对接任务，金标保留、陷阱拦截" },
    { big: "50 / 20", sub: "子 agent 接入硬顶 / 眼前 listing 硬顶" },
  ];
  nums.forEach((n, i) => {
    const x = MARGIN_X + i * 3.95;
    s.addText(n.big, {
      x,
      y: 1.85,
      w: 3.75,
      h: 0.7,
      fontFace: FONT.head,
      fontSize: 28,
      color: COLOR.forest,
      margin: 0,
    });
    s.addText(n.sub, {
      x,
      y: 2.55,
      w: 3.75,
      h: 0.7,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
  });

  const rows = [
    ["主会话调 autodock-vina", "越权拒绝"],
    ["2D SMILES + 晶体 PDB，无口袋", "Vina 关闭，DiffDock / RDKit / fpocket 打开"],
    ["PDBQT + 口袋 + 电荷", "Vina 打开"],
    ["AlphaFold 受体上跑 MM-GBSA", "关闭"],
    ["蛋白设计专家", "21 个 adaptyv skill（RFdiffusion / ProteinMPNN / BindCraft）"],
    ["单细胞专家", "14 个（此前因组名对不上，是 0）"],
  ];
  rows.forEach((r, i) => {
    const y = 3.4 + i * 0.55;
    s.addShape(pres.shapes.LINE, {
      x: MARGIN_X,
      y,
      w: W - 2 * MARGIN_X,
      h: 0,
      line: { color: COLOR.hairline, width: 0.5 },
    });
    s.addText(r[0], {
      x: MARGIN_X,
      y: y + 0.08,
      w: 4.6,
      h: 0.42,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.ink,
      margin: 0,
    });
    s.addText(r[1], {
      x: MARGIN_X + 4.8,
      y: y + 0.08,
      w: 6.8,
      h: 0.42,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
  });
}

function slide7() {
  const s = pres.addSlide();
  s.background = { color: COLOR.beige };
  addEyebrow(s, "对实验室意味着什么", "07 / 08");

  s.addText("导师不必先当提示词工程师，也能把任务交给对的工具族。", {
    x: MARGIN_X,
    y: 0.95,
    w: 11.6,
    h: 0.8,
    fontFace: FONT.head,
    fontSize: 26,
    color: COLOR.ink,
    margin: 0,
  });

  const labs = [
    {
      t: "小分子对接",
      d: "说「对接 gefitinib 到 EGFR」，系统先看手里是 SMILES 还是 PDBQT。缺口袋就不让 Vina 上场。",
    },
    {
      t: "蛋白与 binder 设计",
      d: "RFdiffusion / ProteinMPNN / BindCraft 走蛋白设计专家。它和 Vina 网格对接不是同一件事。",
    },
    {
      t: "单细胞与空间",
      d: "Scanpy 与 Seurat 成对出现。按你已经在用的栈选，不靠一句 “single-cell analysis”。",
    },
    {
      t: "明确不做的",
      d: "没有在对话里洗完 1800 张社区卡。没有宣称替实验员做完整一轮设计建造测试。89.2% 来自模拟器，不当生产证据。",
    },
  ];
  labs.forEach((L, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = MARGIN_X + col * 5.9;
    const y = 2.0 + row * 2.4;
    s.addShape(pres.shapes.RECTANGLE, {
      x,
      y,
      w: 5.7,
      h: 2.2,
      fill: { color: COLOR.cardCream },
      line: { color: COLOR.hairline, width: 0.5 },
    });
    s.addText(L.t, {
      x: x + 0.28,
      y: y + 0.22,
      w: 5.15,
      h: 0.45,
      fontFace: FONT.head,
      fontSize: 18,
      color: COLOR.ink,
      margin: 0,
    });
    s.addText(L.d, {
      x: x + 0.28,
      y: y + 0.75,
      w: 5.15,
      h: 1.25,
      fontFace: FONT.body,
      fontSize: 14,
      color: COLOR.body,
      margin: 0,
    });
  });
}

function slide8() {
  const s = pres.addSlide();
  s.background = { color: COLOR.cream };
  addEyebrow(s, "参考文献", "08 / 08");

  s.addText("数字都有出处。类比停在类比。", {
    x: MARGIN_X,
    y: 0.95,
    w: 11.6,
    h: 0.6,
    fontFace: FONT.head,
    fontSize: 28,
    color: COLOR.ink,
    margin: 0,
  });

  const refs = [
    "Li et al., arXiv:2601.04748. 技能数超过 50 后准确率迅速变差，20 以内高于 95%。",
    "SkillRouter. arXiv:2603.22455. 只留 name+description，Hit@1 下降 31–44 个百分点；蒸馏描述也补不回读正文的 7–21 点。",
    "Bran et al. ChemCrow. Nat. Mach. Intell. 2024. 18 个化学工具的专家 agent。工具集小的时候成立。",
    "Koch & Crick. The zombie within. Nature 2001. 报告层很窄。对应主会话不看全库。",
    "Desimone & Duncan. Neural mechanisms of selective visual attention. Annu. Rev. Neurosci. 1995. 偏置竞争，不是 zombie 原文。",
    "Firth 1957；Trier 语义场。近邻定义意义。对应成簇写 differs_from。",
    "本仓库 2026-08-17 实测。1852 unique / 24 alias / 347 variant。主会话 1433 token。对接 15 任务走生产 registry。",
  ];
  refs.forEach((r, i) => {
    s.addText(`${i + 1}.  ${r}`, {
      x: MARGIN_X,
      y: 1.7 + i * 0.68,
      w: W - 2 * MARGIN_X,
      h: 0.64,
      fontFace: FONT.body,
      fontSize: 13,
      color: COLOR.body,
      margin: 0,
    });
  });
}

slide1();
slide2();
slide3();
slide4();
slide5();
slide6();
slide7();
slide8();

pres.writeFile({ fileName: "docs/talks/2026-08-17-ai4s-group-meeting.pptx" }).then(() => {
  console.log("wrote docs/talks/2026-08-17-ai4s-group-meeting.pptx");
});
