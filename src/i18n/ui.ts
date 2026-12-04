import type { LocaleCode } from "../types/i18n";
import { uiBriefingEn } from "./uiBriefingEn";
import { uiBriefingZh } from "./uiBriefingZh";
import { uiCopilotEn } from "./uiCopilotEn";
import { uiCopilotZh } from "./uiCopilotZh";
import { uiShellEn } from "./uiShellEn";
import { uiShellZh } from "./uiShellZh";
import { uiSettingsEn } from "./uiSettingsEn";
import { uiSettingsZh } from "./uiSettingsZh";
import { uiWorkspaceEn } from "./uiWorkspaceEn";
import { uiWorkspaceZh } from "./uiWorkspaceZh";

export const UI_EN_US = {
  ...uiShellEn,
  ...uiSettingsEn,
  ...uiWorkspaceEn,
  ...uiBriefingEn,
  ...uiCopilotEn,
} as const;

export type UiKey = keyof typeof UI_EN_US;

const UI_ZH_CN: Record<UiKey, string> = {
  ...uiShellZh,
  ...uiSettingsZh,
  ...uiWorkspaceZh,
  ...uiBriefingZh,
  ...uiCopilotZh,
};

function isChineseLocale(locale: LocaleCode): boolean {
  return locale.trim().toLowerCase().startsWith("zh");
}

function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (params === undefined) {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    const value = params[token];
    return value === undefined ? match : String(value);
  });
}

export function uiT(
  locale: LocaleCode,
  key: UiKey,
  params?: Record<string, string | number>,
): string {
  const dictionary = isChineseLocale(locale) ? UI_ZH_CN : UI_EN_US;
  return interpolate(dictionary[key], params);
}