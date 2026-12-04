import type {
  AttachmentMeta, EmailProcessStatus, ExtractedItem, I18nKey, SpecialEmailType, StoredEmail, VerifyStatus,
} from "../../index";
export type DemoAccountId = "uni_work" | "personal_gmail";

export const DEMO_BATCH_ID = "demo_golden_2027";
export const ACCOUNT_UNI: DemoAccountId = "uni_work";
export const ACCOUNT_PERSONAL: DemoAccountId = "personal_gmail";

export const ACCOUNT_NAMES: Record<DemoAccountId, string> = {
  uni_work: "UNSW Mailbox · alex.chen@uni.edu.au",
  personal_gmail: "Personal Inbox · alex.personal@gmail.com",
};

export const DEMO_RULE_NAMES = {
  course_hw: "课程作业 / Homework & Course",
  rental: "租房 / Rental",
  internship: "实习与活动 / Career & Events",
  bills_otp: "账单与验证码 / Bills & Codes",
  exam_ddl: "考试截止 / Exam Deadlines",
} as const;

export const UNSW_CAREERS = "NovaTech Careers <careers@novatech.example>";
export const UNSW_SERVICES = "UNSW Student Services <services@unsw.edu.au>";
export const MAYA_RAO = "Dr. Maya Rao <maya.rao@unsw.edu.au>";

export interface DemoItemSpec {
  ruleId: string | null;
  title: string;
  summary: string;
  reason: string;
  importanceScore: number;
  deadline?: string | null;
  actionUrl?: string | null;
  fields: Record<string, unknown>;
  verifyMap?: Record<string, VerifyStatus>;
  isIgnored?: boolean;
  extraTags?: string[];
  userLocked?: boolean;
  noticeKey?: I18nKey;
  isParseFallback?: boolean;
}

export interface DemoEmailSpec {
  accountId: DemoAccountId;
  key: string;
  subject: string;
  sender: string;
  receivedAt: string;
  body: string;
  item: DemoItemSpec;
  specialType?: SpecialEmailType;
  status?: EmailProcessStatus;
  isIgnored?: boolean;
  otpCode?: string;
  otpSentence?: string;
  errorCode?: string;
  errorMsg?: string;
  attachments?: AttachmentMeta[];
  linkMap?: Record<string, string>;
}

export function emailIdOf(accountId: DemoAccountId, key: string): string {
  return `${accountId}::${key}`;
}

const COMPANY = "NovaTech Australia";
const ROLE = "Software Engineering Intern";
const LOCATION = "Sydney, NSW";

export const DEMO_FIXTURES_A: readonly DemoEmailSpec[] = [
  {
    accountId: ACCOUNT_UNI,
    key: "intern_apply",
    subject: "2027 Summer Internship — Application Received",
    sender: UNSW_CAREERS,
    receivedAt: "2026-10-02T01:00:00Z",
    body: "Hi Alex,\n\nWe received your application for the 2027 Summer Internship (Software Engineering).\nCompany: NovaTech Australia\nRole: Software Engineering Intern\nStage: Applied\nWe will contact you about the online assessment.\n",
    item: {
      ruleId: "rule_internship",
      title: "2027 Summer Internship — application received",
      summary: "NovaTech acknowledged your application for the Software Engineering Intern role and will send the online assessment next.",
      reason: "Cross-account internship pipeline entry for the Applied stage.",
      importanceScore: 7,
      deadline: null,
      actionUrl: "https://careers.novatech.example/applications",
      fields: { company: COMPANY, role: ROLE, stage: "Applied", deadline: "", salary: "", location: LOCATION, next_action: "Wait for the online assessment invitation." },
      extraTags: ["2027 Summer Internship"],
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "intern_oa",
    subject: "Online Assessment Invitation — 2027 Summer Internship",
    sender: UNSW_CAREERS,
    receivedAt: "2026-10-09T02:00:00Z",
    body: "Your online assessment is ready.\nCompany: NovaTech Australia\nRole: Software Engineering Intern\nStage: Online Assessment\nAssessment code: OA-2027-1180\nDeadline: 2026-10-14 23:59 AEDT\n",
    item: {
      ruleId: "rule_internship",
      title: "Online assessment invitation — 2027 Summer Internship",
      summary: "Complete the online assessment with code OA-2027-1180 before 14 October 2026.",
      reason: "Assessment code and deadline are verified from the invitation.",
      importanceScore: 8,
      deadline: "2026-10-14 23:59 AEDT",
      actionUrl: "https://assess.novatech.example/start",
      fields: { company: COMPANY, role: ROLE, stage: "Online Assessment", deadline: "2026-10-14 23:59 AEDT", salary: "", location: "Online", next_action: "Complete the assessment.", assessment_code: "OA-2027-1180" },
      extraTags: ["2027 Summer Internship"],
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "intern_interview",
    subject: "Interview Invitation — 2027 Summer Internship",
    sender: UNSW_CAREERS,
    receivedAt: "2026-10-20T03:00:00Z",
    body: "You are invited to an interview.\nCompany: NovaTech Australia\nRole: Software Engineering Intern\nStage: Interview\nDeadline: 2026-10-27 14:00 AEDT\nLocation: Sydney, NSW\n",
    item: {
      ruleId: "rule_internship",
      title: "Interview invitation — 2027 Summer Internship",
      summary: "Book your interview slot by 27 October 2026 at 14:00 AEDT in Sydney.",
      reason: "Interview stage with a clear confirmation deadline.",
      importanceScore: 8,
      deadline: "2026-10-27 14:00 AEDT",
      actionUrl: "https://careers.novatech.example/interviews",
      fields: { company: COMPANY, role: ROLE, stage: "Interview", deadline: "2026-10-27 14:00 AEDT", salary: "", location: LOCATION, next_action: "Confirm the interview slot." },
      extraTags: ["2027 Summer Internship"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "intern_final",
    subject: "Interview Confirmation & Panel Details",
    sender: UNSW_CAREERS,
    receivedAt: "2026-10-24T04:00:00Z",
    body: "Your final panel interview is confirmed.\nCompany: NovaTech Australia\nRole: Software Engineering Intern\nStage: Final Interview\nDeadline: 2026-10-29 10:00 AEDT\nPanel: Engineering manager and two team leads.\n",
    item: {
      ruleId: "rule_internship",
      title: "Final panel interview confirmation",
      summary: "Final panel interview confirmed for 29 October 2026 at 10:00 AEDT with the engineering manager and two team leads.",
      reason: "Final interview stage arriving in the personal mailbox.",
      importanceScore: 8,
      deadline: "2026-10-29 10:00 AEDT",
      actionUrl: "https://careers.novatech.example/panel",
      fields: { company: COMPANY, role: ROLE, stage: "Final Interview", deadline: "2026-10-29 10:00 AEDT", salary: "", location: LOCATION, next_action: "Prepare the panel presentation." },
      extraTags: ["2027 Summer Internship"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "intern_offer",
    subject: "Offer — 2027 Summer Internship (Salary Details)",
    sender: UNSW_CAREERS,
    receivedAt: "2026-11-10T05:00:00Z",
    body: "Congratulations! We are pleased to offer you the 2027 Summer Internship.\nCompany: NovaTech Australia\nRole: Software Engineering Intern\nStage: Offer\nSalary: AUD 62,400 pro-rata + 12% super\nOffer deadline: 2026-11-24 23:59 AEDT\nOffer code: OFFER-2027-4410\n",
    item: {
      ruleId: "rule_internship",
      title: "Offer — 2027 Summer Internship",
      summary: "Offer of AUD 62,400 pro-rata plus 12% super; accept with code OFFER-2027-4410 by 24 November 2026.",
      reason: "Verified offer salary and acceptance deadline across the personal mailbox.",
      importanceScore: 10,
      deadline: "2026-11-24 23:59 AEDT",
      actionUrl: "https://careers.novatech.example/offer",
      fields: { company: COMPANY, role: ROLE, stage: "Offer", deadline: "2026-11-24 23:59 AEDT", salary: "AUD 62,400 pro-rata + 12% super", location: LOCATION, next_action: "Accept the offer by the deadline.", offer_code: "OFFER-2027-4410" },
      extraTags: ["2027 Summer Internship"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "intern_onboarding",
    subject: "Offer Acceptance & Onboarding Checklist",
    sender: UNSW_CAREERS,
    receivedAt: "2026-11-18T06:00:00Z",
    body: "Welcome aboard! Please finish onboarding.\nCompany: NovaTech Australia\nRole: Software Engineering Intern\nStage: Onboarding\nSalary: AUD 62,400 pro-rata + 12% super\nDeadline: 2026-12-08\n",
    item: {
      ruleId: "rule_internship",
      title: "Offer acceptance & onboarding checklist",
      summary: "Complete the onboarding checklist by 8 December 2026 to start the 2027 summer internship.",
      reason: "Onboarding deadline follows the accepted offer.",
      importanceScore: 8,
      deadline: "2026-12-08",
      actionUrl: "https://careers.novatech.example/onboarding",
      fields: { company: COMPANY, role: ROLE, stage: "Onboarding", deadline: "2026-12-08", salary: "AUD 62,400 pro-rata + 12% super", location: LOCATION, next_action: "Complete the onboarding checklist." },
      extraTags: ["2027 Summer Internship"],
    },
  },
];

export const DEMO_FIXTURES_B: readonly DemoEmailSpec[] = [
  {
    accountId: ACCOUNT_PERSONAL,
    key: "rent_barker",
    subject: "Rental listing: 12 Barker St, Kensington — $720/week",
    sender: "Domain Rentals <alerts@domain-rentals.example>",
    receivedAt: "2026-11-20T01:00:00Z",
    body: "Rental listing: 12 Barker St, Kensington NSW 2033.\nRent: $720/week\nDistance: 900 m to UNSW\nUtilities: Water included; electricity extra\nAvailable: 2026-12-12\nInspection: https://rentals.example.com/12-barker\n",
    item: {
      ruleId: "rule_rental",
      title: "Rental listing: 12 Barker St, Kensington",
      summary: "12 Barker St at $720/week, 900 m to UNSW, water included and electricity extra, available 12 December 2026.",
      reason: "Shortlisted rental close to campus.",
      importanceScore: 7,
      deadline: null,
      actionUrl: "https://rentals.example.com/12-barker",
      fields: { address: "12 Barker St, Kensington NSW 2033", rent: "$720/week", distance: "900 m to UNSW", utilities: "Water included; electricity extra", available: "2026-12-12", inspection_url: "https://rentals.example.com/12-barker" },
      extraTags: ["Rental & Moving"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "rent_anzac",
    subject: "Rental listing: 45 Anzac Parade, Kensington — $810/week",
    sender: "Domain Rentals <alerts@domain-rentals.example>",
    receivedAt: "2026-11-21T01:30:00Z",
    body: "Rental listing: 45 Anzac Parade, Kensington NSW 2033.\nRent: $810/week\nDistance: 350 m to UNSW\nUtilities: All utilities included\nAvailable: 2026-12-05\nInspection: https://rentals.example.com/45-anzac\n",
    item: {
      ruleId: "rule_rental",
      title: "Rental listing: 45 Anzac Parade, Kensington",
      summary: "45 Anzac Parade at $810/week, 350 m to UNSW with all utilities included, available 5 December 2026.",
      reason: "Closest shortlisted rental with utilities included.",
      importanceScore: 7,
      deadline: null,
      actionUrl: "https://rentals.example.com/45-anzac",
      fields: { address: "45 Anzac Parade, Kensington NSW 2033", rent: "$810/week", distance: "350 m to UNSW", utilities: "All utilities included", available: "2026-12-05", inspection_url: "https://rentals.example.com/45-anzac" },
      extraTags: ["Rental & Moving"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "rent_duke",
    subject: "Rental listing: 8/21 Duke St, Kensington — $680/week",
    sender: "Domain Rentals <alerts@domain-rentals.example>",
    receivedAt: "2026-11-22T02:00:00Z",
    body: "Rental listing: 8/21 Duke St, Kensington NSW 2033.\nRent: $680/week\nDistance: 1.4 km to UNSW\nUtilities: No utilities included\nAvailable: 2026-12-20\nInspection: https://rentals.example.com/8-21-duke\n",
    item: {
      ruleId: "rule_rental",
      title: "Rental listing: 8/21 Duke St, Kensington",
      summary: "8/21 Duke St at $680/week, 1.4 km to UNSW with no utilities included, available 20 December 2026.",
      reason: "Lowest rent on the shortlist.",
      importanceScore: 6,
      deadline: null,
      actionUrl: "https://rentals.example.com/8-21-duke",
      fields: { address: "8/21 Duke St, Kensington NSW 2033", rent: "$680/week", distance: "1.4 km to UNSW", utilities: "No utilities included", available: "2026-12-20", inspection_url: "https://rentals.example.com/8-21-duke" },
      extraTags: ["Rental & Moving"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "rent_viewing",
    subject: "Viewing confirmation — 12 Barker St",
    sender: "Kensington Property <viewings@kensington-property.example>",
    receivedAt: "2026-11-24T03:00:00Z",
    body: "Your viewing is confirmed.\nProperty: 12 Barker St, Kensington\nInspection time: 2026-11-27 17:30 AEDT\nReference: VIEW-12B-4471\nStatus: Confirmed\n",
    item: {
      ruleId: "rule_rental",
      title: "Viewing confirmed — 12 Barker St",
      summary: "Inspection confirmed for 12 Barker St on 27 November 2026 at 17:30 AEDT, reference VIEW-12B-4471.",
      reason: "Confirmed inspection for the chosen property.",
      importanceScore: 8,
      deadline: "2026-11-27 17:30 AEDT",
      actionUrl: "https://kensington-property.example/viewings",
      fields: { address: "12 Barker St, Kensington NSW 2033", inspection_time: "2026-11-27 17:30 AEDT", reference: "VIEW-12B-4471", status: "Confirmed" },
      extraTags: ["Rental & Moving"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "rent_bond",
    subject: "Deposit reminder — 12 Barker St",
    sender: "Kensington Property <accounts@kensington-property.example>",
    receivedAt: "2026-11-29T04:00:00Z",
    body: "Deposit reminder for 12 Barker St.\nAmount: AUD 3,120 (4 weeks)\nDue date: 2026-12-05\nReference: BOND-12B-4471\n",
    item: {
      ruleId: "rule_rental",
      title: "Deposit reminder — 12 Barker St",
      summary: "Pay the AUD 3,120 bond (4 weeks) by 5 December 2026, reference BOND-12B-4471.",
      reason: "Bond payment deadline for the chosen property.",
      importanceScore: 9,
      deadline: "2026-12-05",
      actionUrl: "https://kensington-property.example/pay",
      fields: { address: "12 Barker St, Kensington NSW 2033", amount: "AUD 3,120 (4 weeks)", due_date: "2026-12-05", reference: "BOND-12B-4471" },
      extraTags: ["Rental & Moving"],
    },
  },
];

export const DEMO_FIXTURES_C: readonly DemoEmailSpec[] = [
  {
    accountId: ACCOUNT_UNI,
    key: "otp_login",
    subject: "【NovaBank】登录验证码 / Login verification code 839204",
    sender: "NovaBank <security@novabank.example>",
    receivedAt: "2026-12-04T00:30:00Z",
    body: "Your NovaBank login verification code is 839204. It expires in 5 minutes. Do not share this code.\n",
    specialType: "otp_fasttrack",
    otpCode: "839204",
    otpSentence: "Your NovaBank login verification code is 839204.",
    item: {
      ruleId: "rule_bills_otp",
      title: "NovaBank login verification code 839204",
      summary: "NovaBank login verification code 839204 is verified and ready to use.",
      reason: "One-time passcode fast-track with an exact verified code.",
      importanceScore: 10,
      deadline: null,
      actionUrl: null,
      fields: { otp_or_ref: "839204" },
      extraTags: ["OTP"],
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "exam_ddl",
    subject: "COMP9417 Final Assessment Query Code",
    sender: UNSW_SERVICES,
    receivedAt: "2026-12-03T05:00:00Z",
    body: "COMP9417 final assessment information.\nCourse code: COMP9417\nQuery code: EXAM-2027-5591\nDeadline: 2026-12-18 23:59 AEDT\nSubmit via the exam portal.\n",
    item: {
      ruleId: "rule_exam_ddl",
      title: "COMP9417 final assessment query code",
      summary: "COMP9417 final assessment query code EXAM-2027-5591 is verified; submit before 2026-12-18 23:59 AEDT.",
      reason: "Near-deadline exam query code requiring exact verification.",
      importanceScore: 9,
      deadline: "2026-12-18 23:59 AEDT",
      actionUrl: "https://exams.unsw.edu.au/comp9417",
      fields: { course_code: "COMP9417", query_code: "EXAM-2027-5591", deadline_text: "2026-12-18 23:59 AEDT", exam_url: "https://exams.unsw.edu.au/comp9417" },
      extraTags: ["Exam DDL"],
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "bill_mismatch",
    subject: "Electricity bill BILL-2026-1188 — verification mismatch",
    sender: "Aurora Energy <billing@aurora-energy.example>",
    receivedAt: "2026-11-30T06:00:00Z",
    body: "Your electricity invoice BILL-2026-1188 has an amount due of AUD 284.60.\nReference: BILL-2026-1188\nDue date: 2026-12-10\nPlease review the amount carefully.\n",
    item: {
      ruleId: "rule_bills_otp",
      title: "Electricity bill BILL-2026-1188",
      summary: "Invoice BILL-2026-1188 shows AUD 284.60 due, but the extracted amount AUD 248.60 does not match.",
      reason: "Extracted amount failed exact verification and must be shown in red.",
      importanceScore: 9,
      deadline: "2026-12-10",
      actionUrl: "https://aurora-energy.example/bills",
      fields: { amount: "AUD 248.60", reference: "BILL-2026-1188", due_date: "2026-12-10" },
      verifyMap: { amount: "mismatch" },
      extraTags: ["Bill"],
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "five_tags",
    subject: "Campus round-up: internship, rent, bills, exams and deadlines",
    sender: UNSW_CAREERS,
    receivedAt: "2026-11-26T07:00:00Z",
    body: "A campus round-up covering internship applications, rental listings, bills, exams, and upcoming deadlines.\n",
    item: {
      ruleId: "rule_internship",
      title: "Campus round-up: internship, rent, bills, exams and deadlines",
      summary: "Round-up touching every tracked category: internship, rental, bills, exams, and deadlines.",
      reason: "Tag coverage check across all five tracked rules.",
      importanceScore: 8,
      deadline: null,
      actionUrl: null,
      fields: {},
      extraTags: [DEMO_RULE_NAMES.course_hw, DEMO_RULE_NAMES.rental, DEMO_RULE_NAMES.bills_otp, DEMO_RULE_NAMES.exam_ddl],
    },
  },
];

export const DEMO_FIXTURES_D: readonly DemoEmailSpec[] = [
  {
    accountId: ACCOUNT_UNI,
    key: "mentor_followup",
    subject: "Research assistant opportunity — follow-up",
    sender: MAYA_RAO,
    receivedAt: "2026-11-12T01:00:00Z",
    body: "Hi Alex,\nFollowing up on the research assistant opportunity in my group. Please confirm your interest so we can plan the 2027 workload.\nRegards,\nMaya\n",
    item: {
      ruleId: "rule_internship",
      title: "Research assistant opportunity — follow-up",
      summary: "Dr. Maya Rao is following up on a research assistant opportunity and needs your confirmation.",
      reason: "Career opportunity from the same academic contact.",
      importanceScore: 7,
      deadline: null,
      actionUrl: null,
      fields: { company: "UNSW School of Computer Science", role: "Research Assistant", stage: "Follow-up", deadline: "", salary: "", location: "Kensington, NSW", next_action: "Confirm interest with Dr. Rao." },
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "scholarship_ref",
    subject: "Scholarship application — referee request",
    sender: MAYA_RAO,
    receivedAt: "2026-11-15T02:00:00Z",
    body: "Hi Alex,\nI am happy to act as your scholarship referee. Please send the reference form and the project summary.\nRegards,\nMaya\n",
    item: {
      ruleId: "rule_course_hw",
      title: "Scholarship application — referee request",
      summary: "Dr. Maya Rao agreed to be your scholarship referee and needs the reference form.",
      reason: "Scholarship paperwork tied to coursework tracking.",
      importanceScore: 7,
      deadline: null,
      actionUrl: null,
      fields: { reference: "SCH-2027-3310", deadline_text: "" },
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "tutorial_swap",
    subject: "Enrolment check — tutorial swap",
    sender: MAYA_RAO,
    receivedAt: "2026-11-19T03:00:00Z",
    body: "Hi Alex,\nYour tutorial swap request is noted. Please confirm the new class time before the enrolment deadline.\nRegards,\nMaya\n",
    item: {
      ruleId: "rule_course_hw",
      title: "Enrolment check — tutorial swap",
      summary: "Tutorial swap request noted; confirm the new class time before enrolment closes.",
      reason: "Enrolment administration from the same academic contact.",
      importanceScore: 6,
      deadline: null,
      actionUrl: null,
      fields: { reference: "ENROL-2027-2210", deadline_text: "" },
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "promo_merch",
    subject: "Campus merch Black Friday — 40% off",
    sender: "UNSW Merch Store <shop@unsw-merch.example>",
    receivedAt: "2026-11-23T01:00:00Z",
    body: "Black Friday sale: 40% off campus merchandise this week only. Shop now.\n",
    isIgnored: true,
    item: {
      ruleId: null,
      title: "Campus merch Black Friday — 40% off",
      summary: "Promotional merchandise discount.",
      reason: "Ignored promotion.",
      importanceScore: 1,
      deadline: null,
      actionUrl: null,
      fields: {},
      isIgnored: true,
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "promo_digest",
    subject: "Weekly market digest: deals you may like",
    sender: "Campus Market <digest@campus-market.example>",
    receivedAt: "2026-11-27T02:00:00Z",
    body: "Weekly market digest with deals you may like. Unsubscribe whenever you wish.\n",
    isIgnored: true,
    item: {
      ruleId: null,
      title: "Weekly market digest: deals you may like",
      summary: "Promotional weekly digest.",
      reason: "Ignored promotion.",
      importanceScore: 1,
      deadline: null,
      actionUrl: null,
      fields: {},
      isIgnored: true,
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "promo_megamart",
    subject: "MegaMart flash sale ends tonight",
    sender: "MegaMart <offers@megamart.example>",
    receivedAt: "2026-11-25T03:00:00Z",
    body: "MegaMart flash sale ends tonight. Save on selected household items.\n",
    isIgnored: true,
    item: {
      ruleId: null,
      title: "MegaMart flash sale ends tonight",
      summary: "Promotional flash sale.",
      reason: "Ignored promotion.",
      importanceScore: 1,
      deadline: null,
      actionUrl: null,
      fields: {},
      isIgnored: true,
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "promo_travel",
    subject: "Travel newsletter — summer escapes",
    sender: "Travel Deals <news@travel-deals.example>",
    receivedAt: "2026-12-01T04:00:00Z",
    body: "Summer escapes and travel deals. This is a promotional newsletter.\n",
    isIgnored: true,
    item: {
      ruleId: null,
      title: "Travel newsletter — summer escapes",
      summary: "Promotional travel newsletter.",
      reason: "Ignored promotion.",
      importanceScore: 1,
      deadline: null,
      actionUrl: null,
      fields: {},
      isIgnored: true,
    },
  },
  {
    accountId: ACCOUNT_PERSONAL,
    key: "failed_statement",
    subject: "Aurora Energy statement — extraction failed",
    sender: "Aurora Energy <billing@aurora-energy.example>",
    receivedAt: "2026-12-02T05:00:00Z",
    body: "Aurora Energy statement is attached. Extraction could not complete because the upstream provider timed out and hit a rate limit.\n",
    status: "failed",
    errorCode: "LLMTimeoutError",
    errorMsg: "Upstream timeout after 65000ms; provider rate limit reached (HTTP 429).",
    item: {
      ruleId: null,
      title: "Aurora Energy statement",
      summary: "",
      reason: "",
      importanceScore: 1,
      deadline: null,
      actionUrl: null,
      fields: {},
      noticeKey: "email.parse_fallback",
      isParseFallback: true,
    },
  },
  {
    accountId: ACCOUNT_UNI,
    key: "locked_project",
    subject: "COMP9517 Group Project Brief — manual lock",
    sender: UNSW_SERVICES,
    receivedAt: "2026-11-30T06:00:00Z",
    body: "COMP9517 group project brief and milestones. This item has been manually locked by the user.\n",
    item: {
      ruleId: "rule_course_hw",
      title: "COMP9517 group project brief",
      summary: "Manual-locked COMP9517 group project brief with milestones.",
      reason: "User locked the extracted fields to prevent AI overwrite.",
      importanceScore: 10,
      deadline: "2026-12-10 23:59 AEDT",
      actionUrl: "https://moodle.unsw.edu.au/comp9517",
      fields: { course_code: "COMP9517", assignment_code: "COMP9517-GROUP", deadline_text: "2026-12-10 23:59 AEDT" },
      userLocked: true,
    },
  },
];
export const DEMO_EMAIL_SPECS: readonly DemoEmailSpec[] = [
  ...DEMO_FIXTURES_A,
  ...DEMO_FIXTURES_B,
  ...DEMO_FIXTURES_C,
  ...DEMO_FIXTURES_D,
];
function verifyFor(
  fields: Record<string, unknown>,
  overrides: Record<string, VerifyStatus> | undefined,
): Record<string, VerifyStatus> {
  const map: Record<string, VerifyStatus> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string") {
      if (value.trim().length > 0) map[key] = "verified";
    } else if (typeof value === "number" || typeof value === "boolean") {
      map[key] = "verified";
    }
  }
  return { ...map, ...(overrides ?? {}) };
}

export function buildDemoEmails(specs: readonly DemoEmailSpec[] = DEMO_EMAIL_SPECS): StoredEmail[] {
  return specs.map((spec) => {
    const email: StoredEmail = {
      id: emailIdOf(spec.accountId, spec.key),
      accountId: spec.accountId,
      accountName: ACCOUNT_NAMES[spec.accountId],
      folderName: "Inbox",
      folderType: "inbox",
      subject: spec.subject,
      sender: spec.sender,
      receivedAt: Date.parse(spec.receivedAt),
      cleanMarkdown: spec.body,
      rawPlainText: spec.body,
      linkMap: spec.linkMap ?? {},
      attachments: spec.attachments ?? [],
      inlineImageCount: 0,
      largeImages: [],
      specialType: spec.specialType ?? "normal",
      status: spec.status ?? "tier2_done",
      syncBatchId: DEMO_BATCH_ID,
      isIgnored: spec.isIgnored ?? false,
      ...(spec.otpCode === undefined ? {} : { otpCode: spec.otpCode }),
      ...(spec.otpSentence === undefined ? {} : { otpSentence: spec.otpSentence }),
      ...(spec.errorCode === undefined ? {} : { errorCode: spec.errorCode }),
      ...(spec.errorMsg === undefined ? {} : { errorMsg: spec.errorMsg }),
    };
    return email;
  });
}

export function buildDemoItems(specs: readonly DemoEmailSpec[] = DEMO_EMAIL_SPECS): ExtractedItem[] {
  return specs.map((spec) => {
    const emailId = emailIdOf(spec.accountId, spec.key);
    const ext: Record<string, unknown> = {};
    if (spec.item.extraTags !== undefined) ext["extra_tags"] = spec.item.extraTags;
    if (spec.item.userLocked === true) ext["user_locked"] = true;
    const item: ExtractedItem = {
      id: `${emailId}::item_0`,
      emailId,
      ruleId: spec.item.ruleId,
      syncBatchId: DEMO_BATCH_ID,
      receivedAt: Date.parse(spec.receivedAt),
      title: spec.item.title,
      summary: spec.item.summary,
      reason: spec.item.reason,
      importanceScore: spec.item.importanceScore,
      deadline: spec.item.deadline ?? null,
      actionUrl: spec.item.actionUrl ?? null,
      fields: spec.item.fields,
      verifyMap: verifyFor(spec.item.fields, spec.item.verifyMap),
      isIgnored: spec.item.isIgnored ?? spec.isIgnored ?? false,
      ext,
      ...(spec.item.noticeKey === undefined ? {} : { noticeKey: spec.item.noticeKey }),
      ...(spec.item.isParseFallback === true ? { isParseFallback: true } : {}),
    };
    return item;
  });
}
