import type { TrackedProject, NewProjectInput } from "../state/projectStore";
import { getProjectsSnapshot, projectActions } from "../state/projectStore";
import { getMemorySnapshot, memoryActions } from "../state/memoryStore";
import { getEmailOverride, saveEmailOverride } from "../state/manualOverrideStore";
import type { DemoAccountId } from "./demoFixtureTypes";
import { ACCOUNT_PERSONAL, ACCOUNT_UNI, emailIdOf } from "./demoFixtureTypes";
import { buildDemoEmails, buildDemoItems } from "./demoFixtures";

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return String(value);
}

function ensureProject(name: string, input: Omit<NewProjectInput, "name">): TrackedProject {
  const existing = getProjectsSnapshot().find((project) => project.name === name);
  if (existing === undefined) return projectActions.createProject({ ...input, name });
  if (existing.rows.length === 0) {
    projectActions.updateProject(existing.id, {
      description: input.description,
      linkedRuleIds: input.linkedRuleIds,
      columns: input.columns,
      rows: input.rows,
    });
    return getProjectsSnapshot().find((project) => project.id === existing.id) ?? existing;
  }
  return existing;
}

interface InternRowSpec {
  key: string;
  account: DemoAccountId;
  highlight?: "emerald" | "amber";
}

const INTERN_ROWS: readonly InternRowSpec[] = [
  { key: "intern_apply", account: ACCOUNT_UNI },
  { key: "intern_oa", account: ACCOUNT_UNI },
  { key: "intern_interview", account: ACCOUNT_UNI },
  { key: "intern_final", account: ACCOUNT_PERSONAL },
  { key: "intern_offer", account: ACCOUNT_PERSONAL, highlight: "emerald" },
  { key: "intern_onboarding", account: ACCOUNT_PERSONAL, highlight: "amber" },
];

export function seedGoldenProjects(): string {
  const emails = buildDemoEmails();
  const items = buildDemoItems();
  const emailById = new Map(emails.map((email) => [email.id, email] as const));
  const itemByEmail = new Map(items.map((item) => [item.emailId, item] as const));

  const internRows = INTERN_ROWS.map((spec) => {
    const emailId = emailIdOf(spec.account, spec.key);
    const email = emailById.get(emailId);
    const fields = itemByEmail.get(emailId)?.fields ?? {};
    return {
      id: `row_demo_${spec.key}`,
      emailId,
      cells: {
        company: textOf(fields["company"]),
        stage: textOf(fields["stage"]),
        received: email === undefined ? "" : new Date(email.receivedAt).toISOString().slice(0, 10),
        deadline: textOf(fields["deadline"]),
        salary: textOf(fields["salary"]),
        location: textOf(fields["location"]),
        next_action: textOf(fields["next_action"]),
        account: email?.accountName ?? "",
      },
      ...(spec.highlight === undefined ? {} : { highlight: spec.highlight }),
    };
  });
  const intern = ensureProject("2027 Summer Internship", {
    description: "Cross-account 2027 internship pipeline from application through onboarding.",
    linkedRuleIds: ["rule_internship"],
    keywordFilters: ["2027 Summer Internship", "NovaTech"],
    columns: [
      { key: "company", label: "Company" },
      { key: "stage", label: "Stage" },
      { key: "received", label: "Received" },
      { key: "deadline", label: "Deadline" },
      { key: "salary", label: "Salary" },
      { key: "location", label: "Location" },
      { key: "next_action", label: "Next Action" },
      { key: "account", label: "Account" },
    ],
    rows: internRows,
  });
  for (const spec of INTERN_ROWS) projectActions.includeEmail(intern.id, emailIdOf(spec.account, spec.key));
  projectActions.excludeEmail(intern.id, emailIdOf(ACCOUNT_UNI, "five_tags"));
  projectActions.excludeEmail(intern.id, emailIdOf(ACCOUNT_UNI, "mentor_followup"));

  interface RentalRowSpec {
    id: string;
    key: string;
    highlight?: "emerald" | "amber";
    cells: Record<string, string>;
  }
  const rentalRows: readonly RentalRowSpec[] = [
    { id: "row_demo_rent_barker", key: "rent_barker", highlight: "emerald" as const, cells: { address: "12 Barker St, Kensington NSW 2033", rent: "$720/week", distance: "900 m to UNSW", utilities: "Water included; electricity extra", status: "Chosen" } },
    { id: "row_demo_rent_anzac", key: "rent_anzac", cells: { address: "45 Anzac Parade, Kensington NSW 2033", rent: "$810/week", distance: "350 m to UNSW", utilities: "All utilities included", status: "Shortlist" } },
    { id: "row_demo_rent_duke", key: "rent_duke", cells: { address: "8/21 Duke St, Kensington NSW 2033", rent: "$680/week", distance: "1.4 km to UNSW", utilities: "No utilities included", status: "Shortlist" } },
    { id: "row_demo_rent_viewing", key: "rent_viewing", cells: { address: "12 Barker St, Kensington NSW 2033", rent: "", distance: "", utilities: "", status: "Confirmed" } },
    { id: "row_demo_rent_bond", key: "rent_bond", highlight: "amber" as const, cells: { address: "12 Barker St, Kensington NSW 2033", rent: "AUD 3,120 (4 weeks)", distance: "", utilities: "", status: "Deposit due" } },
  ];
  const rental = ensureProject("Rental & Moving", {
    description: "Kensington rental shortlist, inspection, and bond tracking for the move.",
    linkedRuleIds: ["rule_rental"],
    keywordFilters: ["Barker St", "Anzac Parade", "Duke St"],
    columns: [
      { key: "address", label: "Address" },
      { key: "rent", label: "Rent" },
      { key: "distance", label: "Distance" },
      { key: "utilities", label: "Utilities" },
      { key: "status", label: "Status" },
    ],
    rows: rentalRows.map((row) => ({
      id: row.id,
      emailId: emailIdOf(ACCOUNT_PERSONAL, row.key),
      cells: row.cells,
      ...(row.highlight === undefined ? {} : { highlight: row.highlight }),
    })),
  });
  for (const row of rentalRows) projectActions.includeEmail(rental.id, emailIdOf(ACCOUNT_PERSONAL, row.key));
  projectActions.excludeEmail(rental.id, emailIdOf(ACCOUNT_UNI, "five_tags"));

  return intern.id;
}

export function seedGoldenMemories(internshipProjectId: string): void {
  const existingIds = new Set(getMemorySnapshot().map((note) => note.id));
  if (!existingIds.has("mem_demo_global_verify")) {
    memoryActions.upsertNote({
      id: "mem_demo_global_verify",
      title: "Global: verification first",
      content: "Always surface verified codes and flag mismatch fields in red before anything else.",
      scope: "global",
      pinned: true,
    });
  }
  if (!existingIds.has("mem_demo_project_internship")) {
    memoryActions.upsertNote({
      id: "mem_demo_project_internship",
      title: "2027 Summer Internship: offer focus",
      content: "Track the 2027 Summer Internship across both mailboxes. The offer is AUD 62,400 pro-rata + 12% super, acceptance is due 2026-11-24, and onboarding finishes 2026-12-08.",
      scope: `project:${internshipProjectId}`,
    });
  }
  if (!existingIds.has("mem_demo_rule_exam")) {
    memoryActions.upsertNote({
      id: "mem_demo_rule_exam",
      title: "Exam DDL rule",
      content: "Surface exam query codes with exact verification and always show the AEDT deadline next to the course code.",
      scope: "rule:rule_exam_ddl",
    });
  }
  if (!existingIds.has("mem_demo_chat_scratch")) {
    memoryActions.upsertNote({
      id: "mem_demo_chat_scratch",
      title: "Chat scratchpad",
      content: "Chat-only scratchpad: temporary notes that are never injected into report background memory.",
      scope: "chat_only",
    });
  }
}

export function seedGoldenLockedOverride(): void {
  const emailId = emailIdOf(ACCOUNT_UNI, "locked_project");
  if (getEmailOverride(emailId) !== undefined) return;
  saveEmailOverride({
    emailId,
    user_locked: true,
    ruleId: "rule_course_hw",
    extraTags: ["manual-lock"],
    priority: "high",
    importanceScore: 10,
    title: "Manually locked: COMP9517 group brief",
    fields: { course_code: "COMP9517", assignment_code: "COMP9517-GROUP", deadline_text: "2026-12-10 23:59 AEDT" },
    updatedAt: Date.now(),
  });
}