import type {
  EmailCursor,
  EmailMeta,
  MailAccountInfo,
  MailAdapter,
  RawEmail,
} from "../types/adapter";

const safeCareer =
  "https://aus01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fcareers.unsw.edu.au%2Fevents%2Fcareer-fair-2026&data=05%7C02%7Cstudent%40unsw.edu.au%7C8f3a1c9d2e4b%7C3f2504e04f8911d39a0c0305e82c3301%7C0%7C0%7C638450987654321000%7CUnknown%7CTWFpbGZsb3d8eyJWIjoiMC4wLjAwMDAiLCJQIjoiV2luMzIiLCJBTiI6Ik1haWwiLCJXVCI6Mn0%3D%7C3000%7C%7C%7C&sdata=Rk2b8Vq1mN7pLx4Tz9wC3jH6yA0sD5fG8hJ1kM4nP6q%3D&reserved=0";
const safeLibrary =
  "https://aus01.safelinks.protection.outlook.com/?url=https%3A%2F%2Flibrary.unsw.edu.au%2Fnotices%2Fmaintenance-march&data=05%7C02%7Cstudent%40unsw.edu.au%7C9a2b3c4d5e6f%7C3f2504e04f8911d39a0c0305e82c3301%7C0%7C0%7C638450988765432000%7CUnknown%7CTWFpbGZsb3d8eyJWIjoiMC4wLjAwMDAiLCJQIjoiV2luMzIiLCJBTiI6Ik1haWwiLCJXVCI6Mn0%3D%7C3000%7C%7C%7C&sdata=Tm4n6Bq8pR2sV0xY3zA5cD7fG9hJ1kL4mN6oP8qR0s%3D&reserved=0";
const safeResearch =
  "https://aus01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fresearch.unsw.edu.au%2Fworkshops%2Fgrant-writing&data=05%7C02%7Cstudent%40unsw.edu.au%7C1c4d7e9f0a2b%7C3f2504e04f8911d39a0c0305e82c3301%7C0%7C0%7C638450989876543000%7CUnknown%7CTWFpbGZsb3d8eyJWIjoiMC4wLjAwMDAiLCJQIjoiV2luMzIiLCJBTiI6Ik1haWwiLCJXVCI6Mn0%3D%7C3000%7C%7C%7C&sdata=Wp3q5rT7uV9xZ1bD4fH6jK8mN0pR2sU5vX7yA9cE1gI%3D&reserved=0";
const safeEvents =
  "https://aus01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevents.unsw.edu.au%2Fcalendar%2Fweek-10&data=05%7C02%7Cstudent%40unsw.edu.au%7C2e5f8a0b1c3d%7C3f2504e04f8911d39a0c0305e82c3301%7C0%7C0%7C638450990987654000%7CUnknown%7CTWFpbGZsb3d8eyJWIjoiMC4wLjAwMDAiLCJQIjoiV2luMzIiLCJBTiI6Ik1haWwiLCJXVCI6Mn0%3D%7C3000%7C%7C%7C&sdata=Yh1j3kL5mN7oP9qR2sT4uV6wX8zA0bC3dE5fG7hI9jK%3D&reserved=0";
const safeDigest =
  "https://aus01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fnews.unsw.edu.au%2Fdigest%2F2026-week-10&data=05%7C02%7Cstudent%40unsw.edu.au%7C3d6a9b2c4e5f%7C3f2504e04f8911d39a0c0305e82c3301%7C0%7C0%7C638450991098765000%7CUnknown%7CTWFpbGZsb3d8eyJWIjoiMC4wLjAwMDAiLCJQIjoiV2luMzIiLCJBTiI6Ik1haWwiLCJXVCI6Mn0%3D%7C3000%7C%7C%7C&sdata=Zk2l4mN6oP8qR0sT2uV4wX6yZ8aB1cD3eF5gH7iJ9kL%3D&reserved=0";

const uniNewsletterHtml = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta name="format-detection" content="telephone=no" /><title>UNSW Weekly Digest - Week 10, 2026</title>
<style type="text/css">body{margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,Helvetica,sans-serif;}table{border-collapse:collapse;}.wrapper{width:100%;background-color:#f4f4f4;}.container{width:640px;margin:0 auto;background-color:#ffffff;}.hero{padding:24px 32px;background-color:#003087;color:#ffffff;}.section-title{font-size:20px;line-height:26px;color:#003087;font-weight:bold;}.footer{font-size:12px;color:#666666;padding:16px 32px;}</style>
<script type="text/javascript">window.__digest=window.__digest||[];window.__digest.push({event:"open",campaign:"unsw-w10-2026",segment:"student"});</script></head>
<body bgcolor="#f4f4f4" style="margin:0;padding:0;background-color:#f4f4f4;"><noscript>This newsletter is best viewed with images and scripts enabled. Key dates are listed in the text below.</noscript>
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">UNSW Week 10 digest: Career Fair, Library Maintenance and a Research Grant Workshop inside this edition.</div>
<table class="wrapper" width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" bgcolor="#f4f4f4" style="width:100%;background-color:#f4f4f4;margin:0;padding:0;"><tr><td align="center" valign="top" style="padding:0;margin:0;"><table class="container" width="640" cellpadding="0" cellspacing="0" border="0" role="presentation" bgcolor="#ffffff" style="width:640px;background-color:#ffffff;margin:0 auto;">
<tr><td class="hero" align="left" valign="middle" style="padding:24px 32px;background-color:#003087;color:#ffffff;"><h1 style="margin:0;font-size:24px;line-height:30px;">UNSW Weekly Digest</h1><p style="margin:8px 0 0 0;font-size:14px;line-height:20px;">Week 10, 2026 | Kensington Campus</p></td></tr>
<tr><td style="padding:24px 32px;"><h2 class="section-title">Career Fair 2026</h2><p style="font-size:15px;line-height:22px;color:#222222;">Meet more than 80 employers at the annual Career Fair. Bring your resume and student ID to the Roundhouse.</p><p><a href="${safeCareer}" target="_blank" rel="noopener" style="color:#003087;">Register for the Career Fair</a></p></td></tr>
<tr><td style="padding:24px 32px;border-top:1px solid #e5e5e5;"><h2 class="section-title">Library Maintenance</h2><p style="font-size:15px;line-height:22px;color:#222222;">The Main Library will be closed for scheduled maintenance on Saturday 14 March. Online resources remain available.</p><p><a href="${safeLibrary}" target="_blank" rel="noopener" style="color:#003087;">View the maintenance notice</a></p></td></tr>
<tr><td style="padding:24px 32px;border-top:1px solid #e5e5e5;"><h2 class="section-title">Research Grant Workshop</h2><p style="font-size:15px;line-height:22px;color:#222222;">Join the grant-writing workshop for early-career researchers on Tuesday 17 March at 2pm.</p><p><a href="${safeResearch}" target="_blank" rel="noopener" style="color:#003087;">Book a workshop seat</a></p></td></tr>
<tr><td align="center" style="padding:8px 32px 16px 32px;"><p style="font-size:15px;line-height:22px;color:#222222;">Early registrations close soon.</p><p><a href="${safeCareer}" target="_blank" rel="noopener" style="color:#003087;">Register early and skip the queue</a></p></td></tr>
<tr><td align="center" style="padding:8px 32px 16px 32px;"><p><a href="${safeEvents}" target="_blank" rel="noopener" style="color:#003087;">Browse the full events calendar</a></p><p><a href="${safeDigest}" target="_blank" rel="noopener" style="color:#003087;">Read the full week 10 digest online</a></p></td></tr>
<tr><td class="footer" align="left" style="padding:16px 32px;font-size:12px;color:#666666;border-top:1px solid #e5e5e5;"><p style="margin:0;">UNSW Sydney, Kensington NSW 2052, Australia.</p><p style="margin:6px 0 0 0;">You are receiving this because you are an enrolled student.</p></td></tr>
</table></td></tr></table>
<img src="https://track.unsw.edu.au/pixel.gif" width="1" height="1" alt="" style="display:block;border:0;outline:none;text-decoration:none;" /></body></html>`;

const facultyHomeworkHtml = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" /><title>COMP9417 Homework 1</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#222222;"><table width="600" cellpadding="0" cellspacing="0" border="0" role="presentation"><tr><td style="padding:24px;">
<h2 style="margin:0 0 12px 0;color:#003087;">COMP9417 Homework 1 Released</h2><p>Dear students,</p><p>Homework 1 for COMP9417 Machine Learning is now available. Your assignment code is <strong>HW-2026-8841</strong>.</p>
<p>The submission deadline is <strong>2026-04-15 23:59 AEST</strong>. Late submissions receive a 10% penalty per day.</p>
<p>Submit your report and notebook via the Moodle submission portal: <a href="https://moodle.telt.unsw.edu.au/mod/assign/view.php?id=884100">COMP9417 Moodle submission portal</a>.</p>
<p>The specification PDF is attached to this email.</p><p>Regards,<br />Prof. Sarah Lin</p></td></tr></table></body></html>`;

const rentalPromoHtml = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" /><title>New rental alert</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;background:#f2f2f2;"><table width="600" cellpadding="0" cellspacing="0" border="0" role="presentation" bgcolor="#ffffff"><tr><td style="padding:24px;">
<h2 style="margin:0 0 12px 0;">New rental listing in Kensington</h2><p><strong>18 Anzac Parade, Kensington NSW 2033</strong></p><p>2 Bed | 2 Bath | 1 Car</p><p style="font-size:20px;color:#0a7d2c;"><strong>$780/week</strong></p>
<p>Light-filled apartment moments from UNSW and the light rail.</p><p><a href="https://domain-rentals.example.com/inspection/book/99281">Book an inspection</a></p>
<hr /><p style="font-size:12px;color:#888888;">You are receiving this promotional alert because you saved a search. <a href="https://domain-rentals.example.com/unsubscribe?token=abc99281">Unsubscribe</a> from property alerts.</p></td></tr></table></body></html>`;

const bankOtpHtml = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" /><title>登录安全验证码</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;"><p>尊敬的客户：</p><p>您的登录验证码为 839204，请在 5 分钟内完成验证，切勿向他人泄露。</p><p>如非本人操作，请立即联系客服。</p><p>【智件银行】</p></body></html>`;

const imagePosterHtml = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" /></head><body><p>2026 智创黑客松海报 / Hackathon Poster</p><img src="cid:poster_main" alt="" width="600" height="900" /></body></html>`;

const adminNoticeHtml = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8" /><title>Rückmeldung SoSe 2026</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#222222;"><table width="640" cellpadding="0" cellspacing="0" border="0" role="presentation"><tr><td style="padding:24px;">
<h2>Immatrikulationsamt / Enrollment Office: Rückmeldung SoSe 2026</h2><p>Sehr geehrte Studierende, / Dear students,</p>
<p>bitte melden Sie sich für das Sommersemester 2026 zurück. Your registration reference is <strong>TUM-REG-2026-4410</strong>.</p>
<p>Die Zahlungsfrist für den Semesterbeitrag endet am <strong>15.05.2026</strong>. The fee payment deadline is 15 May 2026.</p>
<p>Rückmeldung im TUMonline-Portal: <a href="https://campus.tum.de/tumonline/rueckmeldung">https://campus.tum.de/tumonline/rueckmeldung</a></p>
<p>Mit freundlichen Grüßen,<br />Immatrikulationsamt / Enrollment Office</p><hr /><p><strong>Quoted history / Zitierte Historie:</strong></p>
<blockquote style="margin:0 0 0 16px;padding-left:12px;border-left:2px solid #cccccc;color:#555555;">
<p>&gt; From: Student Services</p><p>&gt; Sent: Monday, 2 March 2026 09:15</p><p>&gt; To: Enrollment Office</p><p>&gt; Subject: Re: Rückmeldung SoSe 2026</p>
<p>&gt; Please confirm the registration reference for the summer semester.</p><p>&gt; We received your inquiry and forwarded it to the enrollment team.</p><p>&gt; The reference will be included in the official notice.</p>
<p>&gt; Kind regards, Student Services</p><p>&gt; -----Original Message-----</p><p>&gt; From: Enrollment Office</p><p>&gt; Sent: Friday, 27 February 2026 16:40</p>
<p>&gt; Subject: Rückmeldung SoSe 2026</p><p>&gt; The re-registration window opens on 1 March 2026.</p><p>&gt; Please keep your reference number ready.</p></blockquote></td></tr></table></body></html>`;

export const DEFAULT_MOCK_EMAILS: readonly RawEmail[] = [
  {
    id: "acc_uni::<digest-2026-w10@unsw.edu.au>", platformMessageId: "tb-uni-1001", headerMessageId: "<digest-2026-w10@unsw.edu.au>",
    accountId: "acc_uni", accountName: "UNSW Mailbox", folderName: "Inbox", folderType: "inbox",
    subject: "UNSW Weekly Digest - Week 10, 2026", sender: "UNSW Weekly <digest@unsw.edu.au>",
    receivedAt: Date.UTC(2026, 2, 2, 8, 0, 0), htmlBody: uniNewsletterHtml,
    textBody: "UNSW Weekly Digest - Week 10, 2026\nCareer Fair 2026: register via the careers site.\nLibrary Maintenance: Main Library closed Saturday 14 March.\nResearch Grant Workshop: Tuesday 17 March at 2pm.",
    inlineImageCount: 0, largeImages: [], attachments: [],
  },
  {
    id: "acc_uni::<comp9417-hw1-2026@cs.unsw.edu.au>", platformMessageId: "tb-uni-1002", headerMessageId: "<comp9417-hw1-2026@cs.unsw.edu.au>",
    accountId: "acc_uni", accountName: "UNSW Mailbox", folderName: "Inbox", folderType: "inbox",
    subject: "COMP9417 Homework 1 Released - Due 15 Apr 2026", sender: "Prof. Sarah Lin <s.lin@cs.unsw.edu.au>",
    receivedAt: Date.UTC(2026, 2, 5, 6, 30, 0), htmlBody: facultyHomeworkHtml,
    textBody: "COMP9417 Homework 1 Released. Assignment code HW-2026-8841. Deadline 2026-04-15 23:59 AEST. Submit via the Moodle submission portal. See attached COMP9417_HW1_Spec.pdf.",
    inlineImageCount: 0, largeImages: [], attachments: [{ name: "COMP9417_HW1_Spec.pdf", contentType: "application/pdf", size: 248320 }],
  },
  {
    id: "acc_personal::<alert-99281@domain-rentals.example.com>", platformMessageId: "tb-personal-2003", headerMessageId: "<alert-99281@domain-rentals.example.com>",
    accountId: "acc_personal", accountName: "Personal Inbox", folderName: "Inbox", folderType: "inbox",
    subject: "Rental alert: 18 Anzac Parade, Kensington NSW 2033", sender: "Domain Property Alerts <alerts@domain-rentals.example.com>",
    receivedAt: Date.UTC(2026, 2, 4, 10, 0, 0), htmlBody: rentalPromoHtml,
    textBody: "New rental listing: 18 Anzac Parade, Kensington NSW 2033. 2 Bed | 2 Bath | 1 Car. $780/week. Book an inspection. Unsubscribe from property alerts.",
    inlineImageCount: 0, largeImages: [], attachments: [],
  },
  {
    id: "acc_personal::<otp-839204@bank.example.cn>", platformMessageId: "tb-personal-2004", headerMessageId: "<otp-839204@bank.example.cn>",
    accountId: "acc_personal", accountName: "Personal Inbox", folderName: "Inbox", folderType: "inbox",
    subject: "【智件银行】登录安全验证码", sender: "智件银行 <security@bank.example.cn>",
    receivedAt: Date.UTC(2026, 2, 4, 23, 59, 0), htmlBody: bankOtpHtml,
    textBody: "尊敬的客户：您的登录验证码为 839204，请在 5 分钟内完成验证，切勿向他人泄露。如非本人操作，请立即联系客服。【智件银行】",
    inlineImageCount: 0, largeImages: [], attachments: [],
  },
  {
    id: "acc_uni::<poster-spring-2026@club.unsw.edu.au>", platformMessageId: "tb-uni-1005", headerMessageId: "<poster-spring-2026@club.unsw.edu.au>",
    accountId: "acc_uni", accountName: "UNSW Mailbox", folderName: "Inbox", folderType: "inbox",
    subject: "2026 智创黑客松 / Hackathon Poster", sender: "UNSW Innovation Club <club@unsw.edu.au>",
    receivedAt: Date.UTC(2026, 2, 6, 1, 0, 0), htmlBody: imagePosterHtml,
    textBody: "2026 智创黑客松海报 / Hackathon Poster", inlineImageCount: 1,
    largeImages: [{ contentType: "image/png", base64DataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", estimatedBytes: 32768 }],
    attachments: [],
  },
  {
    id: "acc_uni::<imma-2026-4410@verwaltung.tum.de>", platformMessageId: "tb-uni-1006", headerMessageId: "<imma-2026-4410@verwaltung.tum.de>",
    accountId: "acc_uni", accountName: "UNSW Mailbox", folderName: "Inbox", folderType: "inbox",
    subject: "Immatrikulationsamt / Enrollment Office: Rückmeldung SoSe 2026", sender: "TUM Immatrikulationsamt <imma@verwaltung.tum.de>",
    receivedAt: Date.UTC(2026, 2, 3, 9, 15, 0), htmlBody: adminNoticeHtml,
    textBody: "Immatrikulationsamt / Enrollment Office: Rückmeldung SoSe 2026. Registration reference TUM-REG-2026-4410. Fee payment deadline 15.05.2026. Rueckmeldung: https://campus.tum.de/tumonline/rueckmeldung",
    inlineImageCount: 0, largeImages: [], attachments: [],
  },
];

function cloneRawEmail(email: RawEmail): RawEmail {
  return {
    ...email,
    largeImages: email.largeImages.map((image) => ({ ...image })),
    attachments: email.attachments.map((attachment) => ({ ...attachment })),
  };
}

function toEmailMeta(email: RawEmail): EmailMeta {
  return {
    id: email.id,
    platformMessageId: email.platformMessageId,
    headerMessageId: email.headerMessageId,
    accountId: email.accountId,
    accountName: email.accountName,
    folderId: email.folderId,
    folderName: email.folderName,
    folderType: email.folderType,
    subject: email.subject,
    sender: email.sender,
    receivedAt: email.receivedAt,
  };
}

export class MockAdapter implements MailAdapter {
  public readonly openedMessageIds: string[] = [];

  private readonly emails: readonly RawEmail[];

  constructor(emails: readonly RawEmail[] = DEFAULT_MOCK_EMAILS) {
    this.emails = emails;
  }

  async listAccounts(): Promise<MailAccountInfo[]> {
    const accounts: MailAccountInfo[] = [];
    const seen = new Set<string>();
    for (const email of this.emails) {
      const id = email.accountId;
      if (seen.has(id)) continue;
      seen.add(id);
      accounts.push({ id, name: email.accountName || id });
    }
    return accounts;
  }

  async listNew(
    cursors: EmailCursor[],
    limitPerAccount?: number,
  ): Promise<EmailMeta[]> {
    const cursorMap = new Map<string, number>();
    const accountCursors = new Map<string, number>();
    for (const cursor of cursors) {
      const folderKey = cursor.folderId ?? (cursor.folderName ? `name:${cursor.folderName}` : undefined);
      if (folderKey === undefined) {
        const previous = accountCursors.get(cursor.accountId);
        accountCursors.set(cursor.accountId, previous === undefined ? cursor.lastTimestamp : Math.max(previous, cursor.lastTimestamp));
      } else {
        cursorMap.set(`${cursor.accountId}\u0000${folderKey}`, cursor.lastTimestamp);
      }
    }

    const grouped = new Map<string, RawEmail[]>();
    for (const email of this.emails) {
      if ((email.folderType ?? "inbox") !== "inbox") {
        continue;
      }
      const folderKey = email.folderId ?? (email.folderName ? `name:${email.folderName}` : undefined);
      const lastTimestamp = (folderKey === undefined ? undefined : cursorMap.get(`${email.accountId}\u0000${folderKey}`))
        ?? accountCursors.get(email.accountId) ?? 0;
      if (email.receivedAt < lastTimestamp) {
        continue;
      }
      const bucket = grouped.get(email.accountId);
      if (bucket) {
        bucket.push(email);
      } else {
        grouped.set(email.accountId, [email]);
      }
    }

    const result: EmailMeta[] = [];
    for (const bucket of grouped.values()) {
      bucket.sort((a, b) => a.receivedAt - b.receivedAt);
      const limited =
        limitPerAccount !== undefined && limitPerAccount > 0
          ? bucket.slice(0, limitPerAccount)
          : bucket;
      for (const email of limited) {
        result.push(toEmailMeta(email));
      }
    }
    return result;
  }

  async getRaw(messageId: string): Promise<RawEmail> {
    const email = this.findEmail(messageId);
    if (!email) {
      throw new Error(`MockAdapter: email not found for id "${messageId}"`);
    }
    return cloneRawEmail(email);
  }

  async openInClient(messageId: string): Promise<void> {
    const email = this.findEmail(messageId);
    if (!email) {
      throw new Error(`MockAdapter: email not found for id "${messageId}"`);
    }
    this.openedMessageIds.push(messageId);
  }

  private findEmail(messageId: string): RawEmail | undefined {
    return this.emails.find(
      (email) =>
        email.id === messageId || email.platformMessageId === messageId,
    );
  }
}
