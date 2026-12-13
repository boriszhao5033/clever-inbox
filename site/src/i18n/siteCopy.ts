import type { SiteLocale } from "../lib/themeAndLocale";

export interface PreviewRadarItem {
  tag: string;
  title: string;
  meta: string;
  body: string;
  ageMonths: number;
}

export interface BenchmarkCard {
  value: string;
  unit: string;
  label: string;
  detail: string;
  extra: string;
}

export interface BentoItem {
  tag: string;
  title: string;
  body: string;
}

export interface QuickStartProvider {
  name: string;
  points: readonly string[];
}

export interface SiteCopy {
  meta: { title: string; description: string };
  brand: { name: string; sub: string; tagline: string };
  nav: { benchmarks: string; capabilities: string; quickstart: string; docs: string; github: string };
  theme: { label: string; auto: string; light: string; dark: string };
  locale: { label: string; zh: string; en: string };
  hero: {
    badge: string;
    titleLead: string;
    titleAccent: string;
    titleTail: string;
    subtitle: string;
    chipLocal: string;
    chipReadonly: string;
    chipTools: string;
    downloadCta: string;
    downloadSize: string;
    autoUpdate: string;
    installCta: string;
    githubCta: string;
    checksumLabel: string;
    checksumPending: string;
    copySha: string;
    copied: string;
    copyUnavailable: string;
    mirrorLabel: string;
    updatesLabel: string;
    extensionIdLabel: string;
    securityNote: string;
  };
  preview: {
    windowTitle: string;
    connected: string;
    modelState: string;
    sidebar: readonly string[];
    tabs: { radar: string; briefing: string; chains: string; copilot: string };
    radar: {
      title: string;
      subtitle: string;
      ack: string;
      acknowledged: string;
      undo: string;
      batchAck: string;
      cleared: string;
      empty: string;
      restore: string;
      items: readonly PreviewRadarItem[];
    };
    briefing: {
      title: string;
      subtitle: string;
      replay: string;
      replaying: string;
      done: string;
      categories: readonly string[];
      sections: readonly { heading: string; body: string }[];
    };
    chains: {
      title: string;
      subtitle: string;
      shield: string;
      nodes: readonly { date: string; title: string; note: string }[];
      tableTitle: string;
      headers: readonly string[];
      rows: readonly (readonly string[])[];
      locked: string;
    };
    copilot: {
      title: string;
      subtitle: string;
      userLabel: string;
      userInstruction: string;
      proposalTitle: string;
      scopeLabel: string;
      scopeValue: string;
      changesLabel: string;
      changesValue: string;
      safetyLabel: string;
      safetyValue: string;
      proposed: string;
      applied: string;
      reverted: string;
      confirm: string;
      undo: string;
      done: string;
    };
  };
  benchmarks: {
    eyebrow: string;
    title: string;
    subtitle: string;
    cards: readonly BenchmarkCard[];
    rateTitle: string;
    rateNote: string;
    rates: readonly { name: string; price: string }[];
  };
  bento: {
    eyebrow: string;
    title: string;
    subtitle: string;
    items: readonly BentoItem[];
  };
  quickstart: {
    eyebrow: string;
    title: string;
    subtitle: string;
    stepOne: string;
    stepTwo: string;
    stepThree: string;
    s1title: string;
    s1body: string;
    osDetected: string;
    osManual: string;
    thunderbirdCta: string;
    providerTitle: string;
    providers: readonly QuickStartProvider[];
    providerHint: string;
    s2title: string;
    s2body: string;
    s2steps: readonly string[];
    s2warning: string;
    s2auto: string;
    s3title: string;
    s3body: string;
    localBadge: string;
    baseUrlLabel: string;
    modelLabel: string;
    apiKeyLabel: string;
    apiKeyPlaceholder: string;
    showKey: string;
    hideKey: string;
    usePrimaryLabel: string;
    previewTitle: string;
    previewEmptyKey: string;
    download: string;
    copyText: string;
    downloadSuccess: string;
    copied: string;
    importTitle: string;
    importBody: string;
    templateHint: string;
    privacyNote: string;
  };
  docs: {
    eyebrow: string;
    title: string;
    subtitle: string;
    tabs: { install: string; config: string; manual: string; arch: string };
    hints: { install: string; config: string; manual: string; arch: string };
    tocTitle: string;
    emptyToc: string;
    copyCode: string;
    copiedCode: string;
    openOnGithub: string;
    searchPlaceholder: string;
  };
  footer: {
    tagline: string;
    product: string;
    resources: string;
    docs: string;
    updates: string;
    releases: string;
    source: string;
    install: string;
    copyright: string;
    disclaimer: string;
    safety: string;
  };
}

const ZH: SiteCopy = {
  meta: {
    title: "Clever Inbox 智件箱 · 本地优先的 Thunderbird AI 邮件治理工作台",
    description:
      "数据不上云、原邮件 100% 物理只读、自然语言 20 工具全可达的 Thunderbird 128+ AI 邮件治理工作台。",
  },
  brand: { name: "Clever Inbox", sub: "智件箱", tagline: "本地优先的 AI 邮件治理工作台" },
  nav: { benchmarks: "性能基准", capabilities: "核心能力", quickstart: "3 分钟安装", docs: "文档中心", github: "GitHub 仓库" },
  theme: { label: "主题", auto: "自动", light: "浅色", dark: "深色" },
  locale: { label: "语言", zh: "中文", en: "EN" },
  hero: {
    badge: "v1.1.0 正式版 · Thunderbird 128+ ESR · 本地优先 · 自带密钥",
    titleLead: "把杂乱的收件箱，",
    titleAccent: "提炼成本地知识。",
    titleTail: "原邮件，一封都不动。",
    subtitle:
      "Clever Inbox 是运行在 Thunderbird 里的 AI 邮件治理工作台：邮件数据不上云，原始邮件 100% 物理只读，用自然语言即可触达 20 项治理工具。高优雷达、流式简报、事件链、项目对比与双语翻译，全部沉淀在你的本机。",
    chipLocal: "数据 100% 本地",
    chipReadonly: "原邮件物理只读",
    chipTools: "20 项工具全可达",
    downloadCta: "下载 Clever Inbox v1.1.0 (.xpi)",
    downloadSize: "安装包大小",
    autoUpdate: "自动静默更新",
    installCta: "3 分钟安装向导",
    githubCta: "GitHub 仓库 / Releases",
    checksumLabel: "SHA-256 校验",
    checksumPending: "正式构建后注入",
    copySha: "复制完整 SHA-256",
    copied: "已复制",
    copyUnavailable: "当前构建未附带校验值",
    mirrorLabel: "GitHub Release 镜像直链",
    updatesLabel: "自动更新清单",
    extensionIdLabel: "扩展固定 ID",
    securityNote: "原邮箱只读 · 数据不上云 · 密钥仅存本机",
  },
  preview: {
    windowTitle: "Clever Inbox · 工作台预览",
    connected: "Thunderbird 已连接",
    modelState: "deepseek-flash · 思考关闭",
    sidebar: ["雷达", "简报", "事件链", "项目", "翻译"],
    tabs: { radar: "高优先级雷达", briefing: "流式今日简报", chains: "自动事件链", copilot: "AI 助手确认" },
    radar: {
      title: "高优先级雷达",
      subtitle: "截止日、待办与一次性验证码按紧急度自动上浮。",
      ack: "已知晓",
      acknowledged: "已消警",
      undo: "撤销",
      batchAck: "一键知晓 6 个月前",
      cleared: "已消警",
      empty: "当前没有需要处理的高优事项。",
      restore: "恢复全部",
      items: [
        { tag: "截止日", title: "合同续签确认", meta: "财务与法务 · 今天 18:00", body: "核对第 3 条款并回复签署版本。", ageMonths: 0 },
        { tag: "验证码", title: "客户演示环境验证码", meta: "安全通知 · 2 分钟前", body: "验证码 742 913，10 分钟内有效。", ageMonths: 0 },
        { tag: "待办", title: "项目周报待汇总", meta: "产品团队 · 明天 10:00", body: "将 6 个邮件线程归并为一份摘要。", ageMonths: 0 },
        { tag: "截止日", title: "季度发票报销截止", meta: "行政 · 3 天后", body: "补充行程单并提交报销批次。", ageMonths: 7 },
        { tag: "待办", title: "供应商报价复核", meta: "采购 · 上周", body: "对比三家报价并给出建议。", ageMonths: 8 },
        { tag: "截止日", title: "旧项目归档确认", meta: "项目部 · 6 个月前", body: "确认归档范围后关闭项目。", ageMonths: 9 },
      ],
    },
    briefing: {
      title: "流式今日简报",
      subtitle: "首字 1.5 秒上屏，按紧急、待跟进与信息自动分节。",
      replay: "重播 1.5s 流式生成",
      replaying: "正在流式生成",
      done: "已生成 · 可随时中断恢复",
      categories: ["紧急", "待跟进", "信息", "已归档"],
      sections: [
        { heading: "今天必须先处理", body: "合同续签需在 18:00 前回复；客户演示环境的验证码 10 分钟内有效，请优先完成登录。" },
        { heading: "值得跟进的线程", body: "产品周报已汇总 6 个线程，等待你确认摘要；供应商报价差异主要在交付周期。" },
        { heading: "可以稍后阅读", body: "3 封行业通讯已归档到「阅读」项目，未产生新的待办。" },
      ],
    },
    chains: {
      title: "自动事件链",
      subtitle: "同一事项的邮件按时间归并，抑制盾防止已归档线程死灰复燃。",
      shield: "防复活抑制盾已启用",
      nodes: [
        { date: "3 月 02 日", title: "供应商报价 v1", note: "首次报价与交付周期" },
        { date: "3 月 04 日", title: "法务条款修订", note: "补充数据保留与保密条款" },
        { date: "3 月 06 日", title: "最终签署版", note: "双方确认，进入项目表" },
      ],
      tableTitle: "关联项目对比",
      headers: ["字段", "当前项目", "上一版本"],
      rows: [
        ["合同金额", "¥ 486,000", "¥ 512,000"],
        ["交付日期", "2026-04-18", "2026-04-30"],
        ["负责人", "林澈", "待定"],
      ],
      locked: "已锁定",
    },
    copilot: {
      title: "AI 助手确认卡",
      subtitle: "先预览、再确认，任何变更都可以一键撤销。",
      userLabel: "你的指令",
      userInstruction: "把过去 90 天所有发票邮件归到「财务」项目，只保留待报销的 12 封。",
      proposalTitle: "变更预览 · 等待确认",
      scopeLabel: "作用范围",
      scopeValue: "发件域 + 关键词：发票 / 报销 · 过去 90 天",
      changesLabel: "预计变更",
      changesValue: "12 封邮件归入项目 · 0 封删除 · 0 封移动",
      safetyLabel: "安全承诺",
      safetyValue: "原邮箱 0 修改，仅更新本地工作区",
      proposed: "预览待确认",
      applied: "已执行 · 可一键撤销",
      reverted: "已撤销 · 回到初始状态",
      confirm: "确认执行",
      undo: "一键撤销",
      done: "已执行",
    },
  },
  benchmarks: {
    eyebrow: "实测基准",
    title: "真实邮件，真实耗时，真实成本。",
    subtitle: "所有数字来自空白环境中的真实 IMAP 拉取与双阶段 AI 清洗，不使用合成语料。",
    cards: [
      {
        value: "1",
        unit: "分 50 秒",
        label: "1,000 封真实邮件冷启动",
        detail: "空白环境真实 IMAP 拉取 + 双阶段 AI 清洗。",
        extra: "3,501 封本地重洗 6 分 01 秒 · 约 580 封/分钟线性吞吐",
      },
      {
        value: "~89",
        unit: "Tokens / 封",
        label: "2,043 封真实邮件脱水",
        detail: "总计仅 181,928 Tokens。",
        extra: "HTML 确定性脱水 + 显式禁思模式，零冗余推理",
      },
      {
        value: "¥0.23",
        unit: "/ $0.035",
        label: "2,043 封谷时总成本",
        detail: "每 1,000 封仅 ¥0.11–0.16，工作日高峰也仅 ¥0.47。",
        extra: "deepseek-flash 谷时费率明细见下",
      },
      {
        value: "4",
        unit: "项只读权限",
        label: "最小权限边界",
        detail: "仅 accountsRead、messagesRead、storage、tabs。",
        extra: "零删改发信权限，原邮件 100% 物理安全",
      },
    ],
    rateTitle: "deepseek-flash 谷时官方费率",
    rateNote: "按 2026 年官方公开单价换算，实际账单以服务商为准。",
    rates: [
      { name: "缓存命中输入", price: "¥0.02 / M tokens" },
      { name: "未命中输入", price: "¥1.00 / M tokens" },
      { name: "输出", price: "¥4.00 / M tokens" },
    ],
  },
  bento: {
    eyebrow: "核心能力",
    title: "六件事，把邮件从负债变成资产。",
    subtitle: "每一层都只读写本机工作区，不动原邮箱一封邮件。",
    items: [
      {
        tag: "雷达",
        title: "高优动态多行雷达",
        body: "1–4 列自适应、拖拽增行、原位消警。验证码、截止日与待办按紧急度上浮，确认后零堆积。",
      },
      {
        tag: "简报",
        title: "1.5 秒流式今日简报",
        body: "实时流式首字上屏，按紧急与待跟进分节；原子级中途停止，下一次可无损恢复。",
      },
      {
        tag: "事件链",
        title: "防复活事件链 + 项目对比",
        body: "时间顺序归并线程，抑制记忆防止已归档邮件死灰复燃；增量补丁与单元格锁定保护人工修改。",
      },
      {
        tag: "助手",
        title: "20 工具全可达智能助手",
        body: "7 项只读 + 13 项预览确认；空筛选防误伤全库熔断，单卡撤销与对话级逆序回滚。",
      },
      {
        tag: "翻译",
        title: "原邮件无损排版双语翻译",
        body: "保留图片、表格与超链接的原始排版，本地持久化缓存，重复阅读零额外成本。",
      },
      {
        tag: "修复",
        title: "分层修复与配置存档",
        body: "8 档同步预设 7d–10y、差集回补、分层数据查验修复，以及自动剥离密钥的配置存档迁移。",
      },
    ],
  },
  quickstart: {
    eyebrow: "3 分钟安装",
    title: "从下载到第一份简报，只需三步。",
    subtitle: "不需要服务器、数据库或 Python 环境。Thunderbird 128+ ESR 与一个你信任的模型密钥即可。",
    stepOne: "01",
    stepTwo: "02",
    stepThree: "03",
    s1title: "准备客户端与邮箱",
    s1body: "安装 Thunderbird 128+ ESR，并在其中添加你的邮箱账户。系统已按当前访问环境自动选择下载入口。",
    osDetected: "已识别当前系统",
    osManual: "也可手动切换系统",
    thunderbirdCta: "前往 Thunderbird 官方下载",
    providerTitle: "常见邮箱配置要点",
    providers: [
      { name: "Gmail", points: ["在 Thunderbird 中选择 Google 登录", "使用 OAuth2，无需应用专用密码", "自动同步收件箱与标签"] },
      { name: "Outlook / Microsoft 365", points: ["选择 Microsoft 账户登录", "支持企业租户双重验证", "IMAP 993 / OAuth2 自动配置"] },
      { name: "163 / QQ 邮箱", points: ["在网页端开启 IMAP 服务并生成授权码", "服务器 imap.163.com / imap.qq.com", "端口 993 · SSL/TLS 全程加密"] },
      { name: "企业 / 高校邮箱", points: ["向 IT 获取 IMAP 主机与端口", "优先 OAuth2，其次授权码", "自签证书需先加入系统信任"] },
    ],
    providerHint: "仅需只读收件能力；智件箱不会删除、移动或代发任何邮件。",
    s2title: "装入 .xpi 插件",
    s2body: "在 Thunderbird 中从文件安装扩展。首次安装会在权限确认框中列出 4 项只读权限。",
    s2steps: [
      "打开「工具 → 附加组件和主题」",
      "点击右上角齿轮图标",
      "选择「从文件安装附加组件…」",
      "选中 clever-inbox-v1.1.0.xpi",
      "核对只读权限并点击「添加」",
    ],
    s2warning: "升级时请直接覆盖安装，切勿先点「移除」；原地覆盖会 100% 无损保留本地数据库。",
    s2auto: "安装 v1.1.0 后，后续版本将通过自托管更新清单自动静默升级。",
    s3title: "一键生成 deepseek-flash 密钥配置文件",
    s3body: "在浏览器内存中生成标准配置文件，下载后拖入智件箱初装向导或「设置 → 模型与密钥」，10 个任务槽位一次配齐。",
    localBadge: "100% 浏览器本地内存生成 · 零网络请求 · 可断网使用",
    baseUrlLabel: "接口地址",
    modelLabel: "首选模型",
    apiKeyLabel: "API Key（可选）",
    apiKeyPlaceholder: "sk-... 也可留空，先下载模板",
    showKey: "显示",
    hideKey: "隐藏",
    usePrimaryLabel: "全部任务槽位复用主密钥",
    previewTitle: "配置预览（已脱敏）",
    previewEmptyKey: "留空 · 下载后填入",
    download: "下载 clever-inbox.keys.json 配置文件",
    copyText: "复制配置文本",
    downloadSuccess: "已生成并开始下载，全程零网络请求。",
    copied: "配置文本已复制",
    importTitle: "如何导入",
    importBody: "打开智件箱初装向导，或在「设置 → 模型与密钥」中点击导入并选择该文件。全部 10 个任务槽位会自动绑定到同一个主密钥。",
    templateHint: "留空 API Key 时，文件会预配好 https://api.deepseek.com 与 deepseek-flash，稍后填入密钥即可。",
    privacyNote: "密钥只存在于当前页面内存与下载文件中，本页面不会发送任何网络请求。",
  },
  docs: {
    eyebrow: "文档中心",
    title: "完整双语手册，随版本同步更新。",
    subtitle: "安装、配置、日常使用与架构维护，全部与仓库单源文档保持一致，网页端零死链。",
    tabs: { install: "安装指南", config: "配置指南", manual: "使用手册", arch: "架构与维护" },
    hints: {
      install: "从下载、安装到无损升级与权限核验。",
      config: "模型密钥、同步范围、清理策略与完整附录。",
      manual: "日常操作、快捷键与故障自查。",
      arch: "数据分层、同步覆盖与长期维护流程。",
    },
    tocTitle: "本页目录",
    emptyToc: "本文档暂无二级或三级标题。",
    copyCode: "复制代码",
    copiedCode: "已复制",
    openOnGithub: "在 GitHub 中查看",
    searchPlaceholder: "搜索文档",
  },
  footer: {
    tagline: "把杂乱收件箱提炼成本地知识，原邮件一封都不动。",
    product: "产品",
    resources: "资源",
    docs: "文档中心",
    updates: "自动更新清单",
    releases: "GitHub Releases",
    source: "源代码",
    install: "安装指南",
    copyright: "Clever Inbox 智件箱 · 本地优先的 Thunderbird AI 邮件治理工作台",
    disclaimer: "本网站为独立开源项目门户，与 Thunderbird 及任何模型服务商无隶属关系。",
    safety: "原邮箱只读 · 数据不上云 · 密钥仅存本机",
  },
};

const EN: SiteCopy = {
  meta: {
    title: "Clever Inbox · A local-first AI mail operations workspace for Thunderbird",
    description:
      "A Thunderbird 128+ AI mail operations workspace: no mail data leaves your machine, original mail is 100% physically read-only, and 20 tools are reachable in natural language.",
  },
  brand: { name: "Clever Inbox", sub: "智件箱", tagline: "A local-first AI mail operations workspace" },
  nav: { benchmarks: "Benchmarks", capabilities: "Capabilities", quickstart: "3-min setup", docs: "Docs", github: "GitHub" },
  theme: { label: "Theme", auto: "Auto", light: "Light", dark: "Dark" },
  locale: { label: "Language", zh: "中文", en: "EN" },
  hero: {
    badge: "v1.1.0 Official Release · Thunderbird 128+ ESR · Local-First BYOK",
    titleLead: "Turn a noisy inbox into",
    titleAccent: "local, structured knowledge.",
    titleTail: "Every original mail stays untouched.",
    subtitle:
      "Clever Inbox is an AI mail operations workspace inside Thunderbird. Mail data never leaves your machine, original messages are 100% physically read-only, and 20 governance tools are reachable in natural language. Priority radar, streaming briefings, event chains, project comparisons and bilingual translation all live locally.",
    chipLocal: "100% local data",
    chipReadonly: "Original mail read-only",
    chipTools: "20 tools reachable",
    downloadCta: "Download Clever Inbox v1.1.0 (.xpi)",
    downloadSize: "Package size",
    autoUpdate: "Silent auto-update",
    installCta: "3-minute setup guide",
    githubCta: "GitHub repo / Releases",
    checksumLabel: "SHA-256 checksum",
    checksumPending: "Injected on official build",
    copySha: "Copy full SHA-256",
    copied: "Copied",
    copyUnavailable: "No checksum in this build",
    mirrorLabel: "GitHub Release mirror",
    updatesLabel: "Auto-update manifest",
    extensionIdLabel: "Fixed extension ID",
    securityNote: "Read-only mailbox · No cloud data · Keys stay local",
  },
  preview: {
    windowTitle: "Clever Inbox · Workspace preview",
    connected: "Thunderbird connected",
    modelState: "deepseek-flash · thinking off",
    sidebar: ["Radar", "Briefing", "Chains", "Projects", "Translate"],
    tabs: { radar: "Priority radar", briefing: "Streaming briefing", chains: "Event chains", copilot: "Assistant approval" },
    radar: {
      title: "Priority radar",
      subtitle: "Deadlines, follow-ups and one-time codes surface by urgency.",
      ack: "Acknowledge",
      acknowledged: "Acknowledged",
      undo: "Undo",
      batchAck: "Acknowledge 6+ months old",
      cleared: "Cleared",
      empty: "Nothing urgent is waiting right now.",
      restore: "Restore all",
      items: [
        { tag: "Deadline", title: "Contract renewal sign-off", meta: "Finance & Legal · today 18:00", body: "Verify clause 3 and reply with the signed version.", ageMonths: 0 },
        { tag: "One-time code", title: "Demo environment code", meta: "Security notice · 2 min ago", body: "Code 742 913, valid for 10 minutes.", ageMonths: 0 },
        { tag: "Follow-up", title: "Weekly project summary", meta: "Product team · tomorrow 10:00", body: "Merge six threads into one digest.", ageMonths: 0 },
        { tag: "Deadline", title: "Quarterly expense cutoff", meta: "Operations · in 3 days", body: "Attach receipts and submit the batch.", ageMonths: 7 },
        { tag: "Follow-up", title: "Vendor quote review", meta: "Procurement · last week", body: "Compare three quotes and recommend one.", ageMonths: 8 },
        { tag: "Deadline", title: "Legacy project archive", meta: "PMO · 6 months ago", body: "Confirm the archive scope and close it.", ageMonths: 9 },
      ],
    },
    briefing: {
      title: "Streaming daily briefing",
      subtitle: "First token on screen in 1.5s, grouped by urgency and follow-ups.",
      replay: "Replay 1.5s stream",
      replaying: "Streaming now",
      done: "Ready · interrupt and resume anytime",
      categories: ["Urgent", "Follow up", "FYI", "Archived"],
      sections: [
        { heading: "Handle these first", body: "The contract renewal needs a reply before 18:00; the demo code expires in 10 minutes, so sign in first." },
        { heading: "Worth following up", body: "The weekly summary merged six threads and needs your confirmation; vendor quotes differ mainly on lead time." },
        { heading: "Read later", body: "Three industry newsletters were archived into Reading, with no new tasks created." },
      ],
    },
    chains: {
      title: "Automatic event chains",
      subtitle: "Messages about one matter merge chronologically, and a suppression shield keeps archived threads from resurfacing.",
      shield: "Anti-revival suppression shield on",
      nodes: [
        { date: "Mar 02", title: "Vendor quote v1", note: "Initial pricing and lead time" },
        { date: "Mar 04", title: "Legal revisions", note: "Retention and confidentiality clauses" },
        { date: "Mar 06", title: "Final signed copy", note: "Approved by both sides, moved into the project table" },
      ],
      tableTitle: "Linked project comparison",
      headers: ["Field", "Current", "Previous"],
      rows: [
        ["Contract value", "¥ 486,000", "¥ 512,000"],
        ["Delivery date", "2026-04-18", "2026-04-30"],
        ["Owner", "Lin Che", "TBD"],
      ],
      locked: "Locked",
    },
    copilot: {
      title: "Assistant approval card",
      subtitle: "Preview first, confirm second, undo any change in one click.",
      userLabel: "Your instruction",
      userInstruction: "Move every invoice email from the last 90 days into the Finance project, keeping only the 12 awaiting reimbursement.",
      proposalTitle: "Change preview · awaiting confirmation",
      scopeLabel: "Scope",
      scopeValue: "Sender domain + keywords: invoice / reimbursement · last 90 days",
      changesLabel: "Planned changes",
      changesValue: "12 messages linked to the project · 0 deleted · 0 moved",
      safetyLabel: "Safety promise",
      safetyValue: "0 changes to the mailbox; only the local workspace is updated",
      proposed: "Preview awaiting confirmation",
      applied: "Applied · undo available",
      reverted: "Reverted · back to the initial state",
      confirm: "Confirm and apply",
      undo: "Undo everything",
      done: "Applied",
    },
  },
  benchmarks: {
    eyebrow: "Measured benchmarks",
    title: "Real mail, real time, real cost.",
    subtitle: "Every number comes from real IMAP fetches and two-stage AI cleaning in a blank environment. No synthetic corpus.",
    cards: [
      {
        value: "1m",
        unit: "50s",
        label: "1,000 real emails, cold start",
        detail: "Real IMAP fetch plus two-stage AI cleaning in a blank environment.",
        extra: "3,501 local re-cleans in 6m 01s · ~580 emails/min linear throughput",
      },
      {
        value: "~89",
        unit: "tokens / email",
        label: "2,043 real emails dehydrated",
        detail: "181,928 tokens in total.",
        extra: "Deterministic HTML dehydration + explicit thinking-off mode, zero redundant reasoning",
      },
      {
        value: "¥0.23",
        unit: "/ $0.035",
        label: "2,043 emails at off-peak cost",
        detail: "Only ¥0.11–0.16 per 1,000 emails; ¥0.47 even at weekday peak.",
        extra: "deepseek-flash off-peak rates below",
      },
      {
        value: "4",
        unit: "read-only permissions",
        label: "Minimal permission boundary",
        detail: "Only accountsRead, messagesRead, storage and tabs.",
        extra: "No delete, move or send permission; original mail is 100% physically safe",
      },
    ],
    rateTitle: "deepseek-flash off-peak official rates",
    rateNote: "Converted from publicly listed 2026 unit prices; the provider's invoice is authoritative.",
    rates: [
      { name: "Cache-hit input", price: "¥0.02 / M tokens" },
      { name: "Cache-miss input", price: "¥1.00 / M tokens" },
      { name: "Output", price: "¥4.00 / M tokens" },
    ],
  },
  bento: {
    eyebrow: "Capabilities",
    title: "Six systems that turn mail from debt into an asset.",
    subtitle: "Every layer reads and writes only the local workspace. Not a single original mail is touched.",
    items: [
      {
        tag: "Radar",
        title: "Adaptive multi-row priority radar",
        body: "1–4 responsive columns, drag-to-grow rows and in-place clearing. Codes, deadlines and follow-ups surface by urgency with zero pile-up.",
      },
      {
        tag: "Briefing",
        title: "1.5s streaming daily briefing",
        body: "First token streams to screen instantly, grouped by urgency and follow-ups; atomic stop mid-stream with lossless resume.",
      },
      {
        tag: "Chains",
        title: "Anti-revival event chains + project diff",
        body: "Threads merge chronologically with suppression memory, while incremental patches and locked cells protect your manual edits.",
      },
      {
        tag: "Assistant",
        title: "20-tool assistant, fully reachable",
        body: "7 read-only plus 13 preview-then-confirm tools; empty-filter circuit breaker prevents whole-library damage, with per-card undo and conversation-level reverse rollback.",
      },
      {
        tag: "Translate",
        title: "Lossless bilingual mail translation",
        body: "Images, tables and hyperlinks keep their original layout, with a local persistent cache so re-reading costs nothing extra.",
      },
      {
        tag: "Repair",
        title: "Layered repair and config archives",
        body: "Eight sync presets from 7d to 10y, coverage diff backfill, layered data verification, and secret-stripped config archive migration.",
      },
    ],
  },
  quickstart: {
    eyebrow: "3-minute setup",
    title: "From download to your first briefing in three steps.",
    subtitle: "No server, database or Python environment. Just Thunderbird 128+ ESR and a model key you trust.",
    stepOne: "01",
    stepTwo: "02",
    stepThree: "03",
    s1title: "Prepare the client and mailbox",
    s1body: "Install Thunderbird 128+ ESR and add your mail account. The download entry is preselected for your current system.",
    osDetected: "Detected system",
    osManual: "Or switch manually",
    thunderbirdCta: "Download Thunderbird officially",
    providerTitle: "Common mailbox settings",
    providers: [
      { name: "Gmail", points: ["Choose Google sign-in inside Thunderbird", "Uses OAuth2, no app-specific password", "Inbox and labels sync automatically"] },
      { name: "Outlook / Microsoft 365", points: ["Sign in with a Microsoft account", "Works with enterprise tenant MFA", "IMAP 993 / OAuth2 auto-configures"] },
      { name: "163 / QQ Mail", points: ["Enable IMAP and generate an app password", "Servers imap.163.com / imap.qq.com", "Port 993 · SSL/TLS end to end"] },
      { name: "Enterprise / university", points: ["Ask IT for the IMAP host and port", "Prefer OAuth2, then app passwords", "Trust self-signed certificates first"] },
    ],
    providerHint: "Read-only inbox access is enough; Clever Inbox never deletes, moves or sends mail.",
    s2title: "Install the .xpi add-on",
    s2body: "Install the add-on from a file inside Thunderbird. The permission prompt lists the four read-only permissions.",
    s2steps: [
      "Open Tools → Add-ons and Themes",
      "Click the gear icon in the top right",
      "Choose Install Add-on From File…",
      "Select clever-inbox-v1.1.0.xpi",
      "Review read-only permissions and click Add",
    ],
    s2warning: "To upgrade, install over the existing version. Never click Remove first; an in-place upgrade preserves the local database losslessly.",
    s2auto: "After v1.1.0, later versions upgrade silently through the self-hosted update manifest.",
    s3title: "Generate a deepseek-flash key config file",
    s3body: "Build a standard config file in browser memory, then drop it into the onboarding wizard or Settings → Models & Keys to wire all 10 task slots at once.",
    localBadge: "100% generated in browser memory · zero network requests · works offline",
    baseUrlLabel: "Base URL",
    modelLabel: "Preferred model",
    apiKeyLabel: "API key (optional)",
    apiKeyPlaceholder: "sk-... or leave blank to download a template",
    showKey: "Show",
    hideKey: "Hide",
    usePrimaryLabel: "Reuse the primary key for every task slot",
    previewTitle: "Config preview (masked)",
    previewEmptyKey: "Blank · fill in after download",
    download: "Download clever-inbox.keys.json",
    copyText: "Copy config text",
    downloadSuccess: "Generated and downloading locally with zero network requests.",
    copied: "Config text copied",
    importTitle: "How to import",
    importBody: "Open the Clever Inbox onboarding wizard, or Settings → Models & Keys, choose import and select this file. All 10 task slots bind to the same primary key.",
    templateHint: "With a blank API key, the file is preconfigured with https://api.deepseek.com and deepseek-flash; add the key later.",
    privacyNote: "The key exists only in this page's memory and the downloaded file. This page sends no network requests.",
  },
  docs: {
    eyebrow: "Docs center",
    title: "Complete bilingual documentation, in lockstep with each release.",
    subtitle: "Install, configuration, daily use and architecture maintenance all come from the repo's single source, with zero dead links on the web.",
    tabs: { install: "Install guide", config: "Configuration", manual: "Manual", arch: "Architecture" },
    hints: {
      install: "From download and install to lossless upgrades and permission checks.",
      config: "Model keys, sync scope, cleanup policy and full appendices.",
      manual: "Daily workflows, shortcuts and troubleshooting.",
      arch: "Data layers, sync coverage and long-term maintenance.",
    },
    tocTitle: "On this page",
    emptyToc: "No second- or third-level headings in this document.",
    copyCode: "Copy code",
    copiedCode: "Copied",
    openOnGithub: "View on GitHub",
    searchPlaceholder: "Search docs",
  },
  footer: {
    tagline: "Turn a noisy inbox into local knowledge, without touching a single original mail.",
    product: "Product",
    resources: "Resources",
    docs: "Docs center",
    updates: "Update manifest",
    releases: "GitHub Releases",
    source: "Source code",
    install: "Install guide",
    copyright: "Clever Inbox · A local-first AI mail operations workspace for Thunderbird",
    disclaimer: "This site is the portal of an independent open-source project and is not affiliated with Thunderbird or any model provider.",
    safety: "Read-only mailbox · No cloud data · Keys stay local",
  },
};

export const SITE_COPY: Record<SiteLocale, SiteCopy> = {
  "zh-CN": ZH,
  "en-US": EN,
};

export function getSiteCopy(locale: SiteLocale): SiteCopy {
  return SITE_COPY[locale];
}