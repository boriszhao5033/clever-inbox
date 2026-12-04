import type {
  AttachmentMeta, EmailProcessStatus, I18nKey, SpecialEmailType, VerifyStatus,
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