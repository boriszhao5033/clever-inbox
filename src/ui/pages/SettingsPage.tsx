import { useState } from "react";
import {
  ChevronDown,
  Cpu,
  Gauge,
  KeyRound,
  Mailbox,
  Search,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { uiT, type LocaleCode, type UiKey } from "../../index";
import { AccountAiDateSection } from "../components/AccountAiDateSection";
import { BatchAcceleratorPoolSection } from "../components/BatchAcceleratorPoolSection";
import { ConfigCheckpointsSection } from "../components/ConfigCheckpointsSection";
import { GeneralPrefsSection } from "../components/GeneralPrefsSection";
import { KeyFileDropzone } from "../components/KeyFileDropzone";
import { NamedKeysSection } from "../components/NamedKeysSection";
import { PromptPolicySection } from "../components/PromptPolicySection";
import { SlotConfigSection } from "../components/SlotConfigSection";
import { UsageAndRerunSection } from "../components/UsageAndRerunSection";
import { uiActions, useUiState, type SettingsTabId } from "../state/uiStore";

export interface SettingsPageProps {
  locale: LocaleCode;
}

type CategoryId = Exclude<SettingsTabId, "usage">;

interface SettingsCategory {
  id: CategoryId;
  labelKey: UiKey;
  descKey: UiKey;
  icon: LucideIcon;
  keywords: string;
}

const CATEGORIES: readonly SettingsCategory[] = [
  {
    id: "keys",
    labelKey: "settings.tab.keys",
    descKey: "settings.nav.keys.desc",
    icon: KeyRound,
    keywords: "keys key api connection secret baseurl base url endpoint import file 密钥 连接 接口 接口地址 地址 导入 文件 新增 保存 删除 更换",
  },
  {
    id: "models",
    labelKey: "settings.tab.models",
    descKey: "settings.nav.models.desc",
    icon: Cpu,
    keywords: "models model task slot assign primary screen extract briefing vision table assistant 模型 任务 分配 槽位 初筛 筛选 提取 简报 视觉 图片 表格 规则 助手 主模型 复用",
  },
  {
    id: "prompts",
    labelKey: "settings.tab.prompts",
    descKey: "settings.nav.prompts.desc",
    icon: Sparkles,
    keywords: "提示词 指令 初筛 深度提取 简报指令 配置存档 存档 prompt instructions directive screening extraction checkpoint",
  },
  {
    id: "general",
    labelKey: "settings.tab.general",
    descKey: "settings.nav.general.desc",
    icon: SlidersHorizontal,
    keywords: "general appearance theme light dark system language timezone blocked sender auto report display accent color palette custom picker hex 常规 外观 主题 浅色 深色 跟随系统 语言 时区 屏蔽 发件人 自动 简报 显示 忽略 主题色彩 主题色 强调色 颜色 配色 取色卡 assistant permissions auto approve locked modification 智能助手 权限 自动批准 锁定修改 解除锁定",
  },
  {
    id: "accounts",
    labelKey: "settings.tab.accounts",
    descKey: "settings.nav.accounts.desc",
    icon: Mailbox,
    keywords: "accounts mailbox ai scope date earliest earliest date range 账户 邮箱 账号 范围 日期 最早 最早日期 智能处理 图片识别 缓存 探测",
  },
  {
    id: "advanced",
    labelKey: "settings.tab.advanced",
    descKey: "settings.nav.advanced.desc",
    icon: Gauge,
    keywords: "usage cache guard limit daily limit reset image probe cache 用量 缓存 守护 上限 每日上限 重置 图片探测 图片探测缓存 今日 本月 rate limit throttle speed concurrency 速率 限流 档位 并发 节流",
  },
  {
    id: "maintenance",
    labelKey: "settings.tab.maintenance",
    descKey: "settings.nav.maintenance.desc",
    icon: Wrench,
    keywords: "maintenance rerun local onboarding guide setup wizard 维护 重跑 本地重跑 向导 初装向导 重置 缓存邮件 重新打开",
  },
];

const DESC_BY_TAB: Record<CategoryId, UiKey> = {
  keys: "settings.desc.keys",
  models: "settings.desc.models",
  prompts: "settings.desc.prompts",
  general: "settings.desc.general",
  accounts: "settings.desc.accounts",
  advanced: "settings.desc.advanced",
  maintenance: "settings.desc.maintenance",
};

function normalizeTab(tab: SettingsTabId): CategoryId {
  return tab === "usage" ? "advanced" : tab;
}

function searchable(category: SettingsCategory, locale: LocaleCode): string {
  return [
    uiT(locale, category.labelKey),
    uiT(locale, category.descKey),
    category.keywords,
  ].join(" ").toLowerCase();
}

export function SettingsPage({ locale }: SettingsPageProps) {
  const uiState = useUiState();
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const normalized = query.trim().toLowerCase();
  const matched = normalized.length === 0
    ? CATEGORIES
    : CATEGORIES.filter((category) => searchable(category, locale).includes(normalized));
  const activeTab = normalizeTab(uiState.settingsTab);
  const visibleTab = matched.some((category) => category.id === activeTab)
    ? activeTab
    : matched[0]?.id ?? activeTab;

  function selectTab(id: CategoryId): void {
    uiActions.setSettingsTab(id);
    setMenuOpen(false);
  }

  function reopenGuide(): void {
    uiActions.setOnboardingCompleted(false);
    uiActions.setOnboardingForceOpen(true);
    uiActions.setActivePage("home");
  }

  function renderNav(): JSX.Element {
    if (matched.length === 0) {
      return <p className="px-2 py-3 text-[11px] ci-text-muted">{uiT(locale, "settings.search.empty")}</p>;
    }
    return (
      <ul className="space-y-1">
        {matched.map((category) => {
          const Icon = category.icon;
          const active = visibleTab === category.id;
          return (
            <li key={category.id}>
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                data-settings-category={category.id}
                onClick={() => selectTab(category.id)}
                className={`ci-nav-item ${active ? "ci-nav-item-active" : ""}`}
              >
                <Icon size={14} className="shrink-0" />
                <span className="truncate text-xs">{uiT(locale, category.labelKey)}</span>
              </button>
              <p className="px-6 pb-1 text-[10px] leading-4 ci-text-muted">{uiT(locale, category.descKey)}</p>
            </li>
          );
        })}
      </ul>
    );
  }

  function renderContent(): JSX.Element {
    if (matched.length === 0) {
      return (
        <div className="ci-card px-4 py-6 text-center text-xs ci-text-muted">
          {uiT(locale, "settings.search.empty")}
        </div>
      );
    }
    if (visibleTab === "keys") {
      return (
        <div className="space-y-4">
          <NamedKeysSection locale={locale} />
          <KeyFileDropzone locale={locale} />
          <BatchAcceleratorPoolSection locale={locale} />
        </div>
      );
    }
    if (visibleTab === "models") {
      return (
        <div className="space-y-4">
          <SlotConfigSection locale={locale} />
          <BatchAcceleratorPoolSection locale={locale} />
        </div>
      );
    }
    if (visibleTab === "prompts") {
      return (
        <div className="space-y-4">
          <PromptPolicySection locale={locale} />
          <ConfigCheckpointsSection locale={locale} />
        </div>
      );
    }
    if (visibleTab === "general") return <GeneralPrefsSection locale={locale} />;
    if (visibleTab === "accounts") return <AccountAiDateSection locale={locale} />;
    if (visibleTab === "advanced") return <UsageAndRerunSection locale={locale} mode="usage" />;
    return (
      <div className="space-y-4">
        <UsageAndRerunSection locale={locale} mode="maintenance" />
        <section className="ci-card p-3">
          <h2 className="text-xs font-semibold">{uiT(locale, "settings.maintenance.guideTitle")}</h2>
          <p className="mt-1 text-[11px] leading-5 ci-text-secondary">{uiT(locale, "settings.maintenance.guideDesc")}</p>
          <button type="button" onClick={reopenGuide} className="ci-btn ci-btn-primary ci-btn-sm mt-2">
            {uiT(locale, "settings.maintenance.openGuide")}
          </button>
        </section>
      </div>
    );
  }

  const searchInput = (testId: string | undefined) => (
    <div className="relative">
      <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 ci-text-muted" />
      <input
        data-testid={testId}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={uiT(locale, "settings.search.placeholder")}
        aria-label={uiT(locale, "settings.search.placeholder")}
        className="ci-input py-1 pl-7 pr-7 text-xs"
      />
      {query.length > 0 ? (
        <button
          type="button"
          onClick={() => setQuery("")}
          aria-label={uiT(locale, "settings.search.clear")}
          title={uiT(locale, "settings.search.clear")}
          className="absolute right-1 top-1/2 -translate-y-1/2 p-1 ci-text-muted hover:text-[var(--ci-text-primary)]"
        >
          ×
        </button>
      ) : null}
    </div>
  );

  return (
    <main className="ci-canvas flex h-full min-h-0 flex-col text-[var(--ci-text-primary)] md:flex-row">
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2 md:hidden">
        <button
          type="button"
          onClick={() => setMenuOpen((value) => !value)}
          className="ci-btn ci-btn-sm w-full justify-between"
          aria-expanded={menuOpen}
        >
          <span className="flex items-center gap-2">
            <SlidersHorizontal size={14} />
            {uiT(locale, "settings.mobile.menu")}
          </span>
          <ChevronDown size={14} className={menuOpen ? "rotate-180 transition-transform" : "transition-transform"} />
        </button>
        {menuOpen ? (
          <div className="mt-2 space-y-2">
            {searchInput(undefined)}
            {renderNav()}
          </div>
        ) : null}
      </div>

      <aside className="hidden w-[220px] shrink-0 flex-col gap-3 border-r border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] p-3 md:flex">
        <div>
          <h1 className="text-sm font-semibold tracking-tight">{uiT(locale, "settings.title")}</h1>
          <p className="mt-0.5 text-[11px] ci-text-muted">{uiT(locale, "settings.subtitle")}</p>
        </div>
        {searchInput("settings-search-input")}
        <nav className="min-h-0 flex-1 overflow-y-auto ci-scroll" aria-label={uiT(locale, "settings.title")}>
          {renderNav()}
        </nav>
      </aside>

      <section className="min-h-0 min-w-0 flex-1 overflow-y-auto ci-scroll">
        <div className="mx-auto w-full max-w-[880px] px-4 py-4 sm:px-6">
          <header className="border-b border-[var(--ci-border-default)] pb-3">
            <h2 className="text-base font-semibold tracking-tight">
              {uiT(locale, CATEGORIES.find((category) => category.id === visibleTab)?.labelKey ?? "settings.title")}
            </h2>
            <p className="mt-1 text-xs ci-text-secondary">{uiT(locale, DESC_BY_TAB[visibleTab])}</p>
          </header>
          <div className="mt-4 space-y-4">{renderContent()}</div>
        </div>
      </section>
    </main>
  );
}
