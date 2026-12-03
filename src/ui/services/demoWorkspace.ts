import type { LocaleCode } from "../../index";
import { getProjectsSnapshot, projectActions } from "../state/projectStore";
import { DEMO_ENDPOINT_URL, DEMO_STARTER_RULES } from "./demoResponder";
import { engine, isMailClientEnv, queries, runSyncJob, store } from "./runtime";

async function seedDemoProjects(): Promise<void> {
  if (getProjectsSnapshot().length > 0) return;
  const emails = await queries.listEmails();
  const rental = emails.find((email) => email.subject.includes("Anzac") || email.subject.toLowerCase().includes("rental"));
  const course = emails.find((email) => email.subject.includes("COMP9417"));
  const bills = emails.find((email) => email.subject.includes("TUM") || email.subject.toLowerCase().includes("registration"));
  projectActions.createProject({
    name: "Kensington Housing",
    description: "Rental shortlist near UNSW with inspection notes.",
    linkedRuleIds: ["rule_rental"],
    keywordFilters: ["Anzac Parade", "rental", "Kensington"],
    columns: [
      { key: "address", label: "Address" },
      { key: "rent", label: "Rent" },
      { key: "status", label: "Status" },
    ],
    rows: [{
      id: "row_demo_housing",
      ...(rental === undefined ? {} : { emailId: rental.id }),
      cells: { address: "18 Anzac Parade, Kensington NSW 2033", rent: "$780/week", status: "Shortlist" },
      highlight: "emerald",
    }],
  });
  projectActions.createProject({
    name: "2026 Semester Deadlines",
    description: "Course work and registration deadlines in one table.",
    linkedRuleIds: ["rule_course_hw", "rule_bills_otp"],
    keywordFilters: ["COMP9417", "TUM", "deadline"],
    columns: [
      { key: "item", label: "Item" },
      { key: "due", label: "Due" },
      { key: "reference", label: "Reference" },
    ],
    rows: [
      {
        id: "row_demo_course",
        ...(course === undefined ? {} : { emailId: course.id }),
        cells: { item: "COMP9417 Homework 1", due: "2026-04-15 23:59 AEST", reference: "HW-2026-8841" },
        highlight: "amber",
      },
      {
        id: "row_demo_bills",
        ...(bills === undefined ? {} : { emailId: bills.id }),
        cells: { item: "TUM Re-registration", due: "15.05.2026", reference: "TUM-REG-2026-4410" },
        highlight: "emerald",
      },
    ],
  });
}

export async function loadOfflineDemoWorkspace(locale: LocaleCode): Promise<boolean> {
  if (isMailClientEnv) return false;
  const config = await queries.getConfig();
  if (config.rules.length === 0) {
    const patch = {
      patch_version: 1,
      summary: "Load offline demo categories",
      operations: DEMO_STARTER_RULES.map((rule) => ({ op: "add_rule" as const, rule })),
    };
    await queries.previewPatch(patch);
    await engine.applyPatch(patch);
  }
  const masked = await queries.listMaskedSlots();
  const tier1 = masked.find((row) => row.slot === "tier1");
  if (tier1?.hasApiKey !== true) {
    const name = locale.startsWith("zh") ? "离线演示" : "Offline Demo";
    const key = await store.saveNamedKey({ name, baseUrl: DEMO_ENDPOINT_URL, apiKey: "offline-demo-key" });
    await store.saveSlotBinding({ slot: "tier1", keyId: key.id, model: "clever-demo" });
  }
  const synced = await runSyncJob({ manualOverride: true });
  if (!synced) return false;
  await seedDemoProjects();
  try {
    await engine.generateReport({ timeScope: { mode: "since_last_report" } });
  } catch {
    return true;
  }
  return true;
}