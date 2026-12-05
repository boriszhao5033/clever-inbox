import zhManual from "./MANUAL.zh-CN.md?raw";
import enManual from "./MANUAL.en-US.md?raw";
import aiInterfaceSpec from "../../docs/AI_INTERFACE_SPEC.md?raw";

export function getManualMarkdown(locale: string): string {
  return locale.trim().toLowerCase().startsWith("zh") ? zhManual : enManual;
}

export function getAiInterfaceSpecMarkdown(): string {
  return aiInterfaceSpec;
}
