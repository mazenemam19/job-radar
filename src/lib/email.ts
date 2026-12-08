import "server-only";
import nodemailer from "nodemailer";
import { formatJobLocation } from "./job-display";
import type { SalaryReport } from "./types";

function createTransporter() {
  const host = process.env.SMTP_HOST!;
  const port = parseInt(process.env.SMTP_PORT ?? "587", 10);
  const user = process.env.SMTP_USER!;
  const secure = port === 465;

  if (process.env.NODE_ENV !== "test") {
    console.log(`[email transport] host=${host} port=${port} secure=${secure} user=${user}`);
  }

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass: process.env.SMTP_PASS! },
  });

  const originalSendMail = transport.sendMail.bind(transport);
  transport.sendMail = async function patchedSendMail(mailOptions) {
    console.log(
      `[smtp send] from=${mailOptions.from} to=${mailOptions.to} subject="${mailOptions.subject}"`,
    );
    const info = await originalSendMail(mailOptions);
    console.log(`[smtp send] ✓ accepted messageId=${info.messageId} response=${info.response}`);
    return info;
  };

  return transport;
}

/**
 * Sends a generic "scan complete" notification after a cron run.
 * No job listings are included — users open the dashboard to see
 * their personalized (post-Gemini) results. This avoids the mismatch
 * where email showed pre-Gemini jobs that the dashboard later filtered.
 *
 * @param companiesScanned  Number of companies scanned this run
 * @param recipient         Email address to send to
 */
export async function sendNewScanNotificationEmail(
  companiesScanned: number,
  recipient: string,
): Promise<void> {
  const transporter = createTransporter();
  const dashboardUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://job-radar-v2.vercel.app";

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#08080f;font-family:Inter,system-ui,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding:32px 16px">
        <table width="600" cellpadding="0" cellspacing="0"
               style="background:#0d0d1a;border-radius:12px;overflow:hidden;border:1px solid #1e1e30">

          <!-- Header -->
          <tr>
            <td style="padding:24px 32px;background:#0f0f20;border-bottom:1px solid #1e1e30">
              <table cellpadding="0" cellspacing="0"><tr>
                <td style="padding-right:12px">
                  <img src="${dashboardUrl}/email-logo.png" width="28" height="28" alt="Job Radar"
                       style="display:block;border-radius:6px">
                </td>
                <td>
                  <h1 style="margin:0;color:#e2e8f0;font-size:22px">Job Radar — New scan complete</h1>
                  <p style="margin:6px 0 0;color:#64748b;font-size:13px">
                    ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
                  </p>
                </td>
              </tr></table>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:32px">
              <p style="margin:0 0 16px;color:#94a3b8;font-size:14px;line-height:1.6">
                We just scanned <strong style="color:#818cf8">${companiesScanned} companies</strong>
                for new job postings. Your personalized feed has been updated.
              </p>
              <p style="margin:0 0 24px;color:#94a3b8;font-size:14px;line-height:1.6">
                Open your dashboard to see matches filtered by your skills,
                preferences, and Gemini prompt.
              </p>
              <a href="${dashboardUrl}/dashboard"
                 style="display:inline-block;padding:12px 28px;background:#6366f1;
                        color:#fff;text-decoration:none;border-radius:8px;
                        font-weight:600;font-size:14px">
                Open your dashboard →
              </a>
              <p style="margin:24px 0 0;color:#475569;font-size:12px">
                Your results are filtered by your own settings — what you see
                in the dashboard is what matches your profile.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:16px 32px;background:#0f0f20;border-top:1px solid #1e1e30;text-align:center">
              <p style="margin:0;color:#475569;font-size:12px">
                Job Radar · Sent to ${recipient} ·
                <a href="${dashboardUrl}/settings" style="color:#64748b">Manage email preferences</a>
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  await transporter.sendMail({
    from: `"Job Radar" <${process.env.SMTP_USER}>`,
    to: recipient,
    subject: "🎯 Job Radar — New jobs available, check your dashboard",
    html,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function scoreColor(score: number): string {
  return score >= 80 ? "#4ade80" : score >= 60 ? "#fbbf24" : "#94a3b8";
}

export interface EmailCandidateJob {
  title: string;
  company: string;
  country: string;
  country_flag: string;
  location: string;
  url: string;
  total_score: number;
  matched_skills: string[];
}

export interface JobCandidateEmailInput {
  recipient: string;
  jobs: EmailCandidateJob[];
  /** Every pre-Gemini candidate for the user, including already-emailed ones. */
  candidateCount: number;
  /** Candidates beyond the top-N cap ("+K more in your feed"). */
  remainingCount: number;
  /** Current candidates with a cached AI-filter pass under the user's prompt. */
  aiFilterPassedCount: number;
  /** Whether the user configured a Gemini API key (drives the filter note). */
  hasGeminiKey: boolean;
}

function buildCandidateEmailHtml(input: JobCandidateEmailInput, dashboardUrl: string): string {
  const { jobs, candidateCount, remainingCount, aiFilterPassedCount, hasGeminiKey } = input;
  const dateStr = new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const filterNote = !hasGeminiKey
    ? "No AI filter is configured yet — add a Gemini API key in Settings to have candidates screened for you."
    : aiFilterPassedCount > 0
      ? `${aiFilterPassedCount} of your ${candidateCount} current candidates passed your AI filter. The new ones above await filtering on your next dashboard visit.`
      : "Your AI filter hasn't reviewed these yet — it runs on your next dashboard visit.";

  const rows = jobs
    .map((job) => {
      const color = scoreColor(job.total_score);
      const score = Math.round(job.total_score);
      const skills = job.matched_skills
        .slice(0, 6)
        .map(
          (skill) =>
            `<span style="display:inline-block;background:rgba(99,102,241,0.18);color:#a5b4fc;font-family:monospace;font-size:10px;padding:2px 7px;border-radius:4px;margin:2px 2px 2px 0;border:1px solid rgba(99,102,241,0.3);">${escapeHtml(skill)}</span>`,
        )
        .join("");

      return `
      <tr>
        <td style="padding:20px 28px;border-bottom:1px solid #1a1a2e;">
          <table width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td>
                <div style="font-size:11px;color:#4a4a6a;font-family:monospace;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:5px;">
                  ${escapeHtml(job.country_flag)}&nbsp; ${escapeHtml(job.company)}${
                    job.country && !/^(unknown|n\/?a)$/i.test(job.country)
                      ? ` &middot; ${escapeHtml(job.country)}`
                      : ""
                  }
                </div>
                <div style="font-size:18px;font-weight:700;color:#ffffff;margin-bottom:8px;line-height:1.3;">
                  ${escapeHtml(job.title)}
                </div>
                <div style="font-size:12px;color:#5a5a7a;margin-bottom:12px;">
                  ${escapeHtml(formatJobLocation(job))}
                </div>
                <div style="margin-bottom:14px;">${skills}</div>
                <a href="${escapeHtml(job.url)}"
                   style="display:inline-block;padding:9px 20px;background:#6366f1;color:#ffffff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;letter-spacing:0.02em;">
                  Apply Now &#x2197;
                </a>
                <a href="${dashboardUrl}/dashboard"
                   style="display:inline-block;margin-left:8px;padding:9px 16px;color:#94a3b8;text-decoration:none;border:1px solid #2a2a4a;border-radius:8px;font-size:13px;">
                  View in feed
                </a>
              </td>
              <td width="72" style="text-align:center;vertical-align:top;padding-left:16px;">
                <div style="width:56px;height:56px;border-radius:50%;background:${color}18;border:2px solid ${color};text-align:center;line-height:52px;font-family:monospace;font-size:17px;font-weight:700;color:${color};">
                  ${score}
                </div>
                <div style="font-size:9px;color:#4a4a6a;font-family:monospace;margin-top:4px;letter-spacing:0.06em;text-transform:uppercase;">score</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
    })
    .join("");

  const moreRow =
    remainingCount > 0
      ? `
      <tr>
        <td style="padding:14px 28px;border-bottom:1px solid #1a1a2e;text-align:center;">
          <span style="font-size:12px;color:#5a5a7a;">+${remainingCount} more in your feed</span>
        </td>
      </tr>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#08080f;font-family:'DM Sans',system-ui,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;">
    ${jobs.length} new job${jobs.length === 1 ? "" : "s"} matched your profile — before your AI filter.
  </div>
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:40px 16px;">
    <tr><td align="center">
      <table width="620" cellpadding="0" cellspacing="0" border="0" style="background:#0d0d1a;border:1px solid #1a1a2e;border-radius:14px;overflow:hidden;">

        <!-- Header -->
        <tr>
          <td style="padding:28px 28px 24px;border-bottom:1px solid #1a1a2e;background:linear-gradient(135deg,#0d0d1a 0%,#111128 100%);">
            <table width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td>
                  <div style="font-size:10px;color:#4a4a6a;font-family:monospace;letter-spacing:0.14em;text-transform:uppercase;margin-bottom:8px;">&#x25CF; Job Radar</div>
                  <div style="font-size:26px;font-weight:800;color:#ffffff;line-height:1.2;margin-bottom:6px;">
                    ${jobs.length} new candidate${jobs.length === 1 ? "" : "s"}
                  </div>
                  <div style="font-size:13px;color:#5a5a7a;">
                    Matched your profile &mdash; before your AI filter &middot; ${dateStr}
                  </div>
                </td>
                <td width="52" style="text-align:right;vertical-align:top;">
                  <img src="${dashboardUrl}/email-logo.png" width="42" height="42" alt="Job Radar"
                       style="display:inline-block;border-radius:10px;">
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Pre-Gemini label -->
        <tr>
          <td style="padding:16px 28px;background:#0f0f20;border-bottom:1px solid #1a1a2e;">
            <div style="font-size:12px;color:#94a3b8;line-height:1.6;">
              These are the jobs you have <strong style="color:#c7d2fe;">before the AI filter</strong>.
              Your dashboard is the same candidate set with your AI filter applied on top.
            </div>
            <div style="font-size:12px;color:#5a5a7a;line-height:1.6;margin-top:6px;">
              ${escapeHtml(filterNote)}
            </div>
          </td>
        </tr>

        <!-- Jobs -->
        ${rows}
        ${moreRow}

        <!-- Footer -->
        <tr>
          <td style="padding:18px 28px;border-top:1px solid #1a1a2e;text-align:center;">
            <div style="font-size:11px;color:#2a2a4a;font-family:monospace;letter-spacing:0.04em;">
              Job Radar &middot; Sent to ${escapeHtml(input.recipient)} &middot;
              <a href="${dashboardUrl}/settings" style="color:#64748b;">Manage email preferences</a>
            </div>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildCandidateEmailText(input: JobCandidateEmailInput, dashboardUrl: string): string {
  const lines = input.jobs.map((job, i) => {
    const country =
      job.country && !/^(unknown|n\/?a)$/i.test(job.country) ? ` · ${job.country}` : "";
    return [
      `${i + 1}. ${job.title} — ${job.company}${country} (score ${Math.round(job.total_score)})`,
      `   ${formatJobLocation(job)}`,
      `   ${job.url}`,
    ].join("\n");
  });

  return [
    `Job Radar — ${input.jobs.length} new candidate${input.jobs.length === 1 ? "" : "s"}`,
    `Matched your profile — before your AI filter.`,
    ...lines,
    ...(input.remainingCount > 0 ? [`+${input.remainingCount} more in your feed`] : []),
    `Open your dashboard: ${dashboardUrl}/dashboard`,
    `Manage email preferences: ${dashboardUrl}/settings`,
  ].join("\n");
}

/**
 * Sends the job-alert email: the user's pre-Gemini candidate set with scores
 * and matched skills, explicitly labeled as "before your AI filter" so the
 * email and the dashboard can never disagree (issue #138). The dashboard is
 * the same candidate set with the user's AI filter applied on top.
 */
export async function sendJobCandidateEmail(input: JobCandidateEmailInput): Promise<void> {
  if (input.jobs.length === 0) return;

  const transporter = createTransporter();
  const dashboardUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://job-radar-v2.vercel.app";

  await transporter.sendMail({
    from: `"Job Radar" <${process.env.SMTP_USER}>`,
    to: input.recipient,
    subject: `🎯 ${input.jobs.length} new candidate${input.jobs.length === 1 ? "" : "s"} — Job Radar`,
    html: buildCandidateEmailHtml(input, dashboardUrl),
    text: buildCandidateEmailText(input, dashboardUrl),
  });
}

function buildSalaryReminderHtml(
  report: SalaryReport | null,
  updateUrl: string,
  dashboardUrl: string,
): string {
  const logoRow = `
              <table cellpadding="0" cellspacing="0" style="margin:0 auto 16px">
                <tr><td>
                  <img src="${dashboardUrl}/email-logo.png" width="28" height="28" alt="Job Radar"
                       style="display:block;border-radius:6px">
                </td></tr>
              </table>`;

  if (!report) {
    return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#08080f;font-family:Inter,system-ui,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding:32px 16px">
        <table width="500" cellpadding="0" cellspacing="0"
               style="background:#0d0d1a;border-radius:12px;overflow:hidden;border:1px solid #1e1e30">
          <tr>
            <td style="padding:32px;text-align:center">
              ${logoRow}
              <p style="margin:0 0 8px;font-size:32px">💼</p>
              <h2 style="margin:0 0 12px;color:#e2e8f0;font-size:20px">
                Share your salary data
              </h2>
              <p style="margin:0 0 24px;color:#94a3b8;font-size:14px;line-height:1.6">
                You haven't submitted a salary report yet.
                It takes less than a minute and helps every developer in the community
                get compensated fairly.
              </p>
              <a href="${updateUrl}"
                 style="display:inline-block;padding:12px 28px;background:#6366f1;
                        color:#fff;text-decoration:none;border-radius:8px;
                        font-weight:600;font-size:14px">
                Add my salary →
              </a>
              <p style="margin:24px 0 0;color:#475569;font-size:12px">
                All salary data is anonymous and helps calibrate the community benchmark.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  const monthsAgo = Math.round(
    (Date.now() - Date.parse(report.last_updated_at)) / (1000 * 60 * 60 * 24 * 30),
  );

  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#08080f;font-family:Inter,system-ui,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding:32px 16px">
        <table width="500" cellpadding="0" cellspacing="0"
               style="background:#0d0d1a;border-radius:12px;overflow:hidden;border:1px solid #1e1e30">
          <tr>
            <td style="padding:32px;text-align:center">
              ${logoRow}
              <p style="margin:0 0 8px;font-size:32px">💼</p>
              <h2 style="margin:0 0 12px;color:#e2e8f0;font-size:20px">
                Time to update your salary data
              </h2>
              <p style="margin:0 0 24px;color:#94a3b8;font-size:14px;line-height:1.6">
                Your last salary report for <strong style="color:#c7d2fe">${report.role_title}</strong>
                was submitted ${monthsAgo} month${monthsAgo !== 1 ? "s" : ""} ago.
                Keeping it current helps every developer in the community get compensated fairly.
              </p>
              <a href="${updateUrl}"
                 style="display:inline-block;padding:12px 28px;background:#6366f1;
                        color:#fff;text-decoration:none;border-radius:8px;
                        font-weight:600;font-size:14px">
                Update my salary →
              </a>
              <p style="margin:24px 0 0;color:#475569;font-size:12px">
                If your salary hasn't changed, your existing entry is already counted.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Sends a monthly salary reminder to a user.
 * - `report` is their most recent salary report, or null if they haven't submitted one yet.
 * - When null, the email is a generic first-time prompt; when present, it references
 *   the specific report and how long ago it was submitted.
 */
export async function sendSalaryReminderEmail(
  report: SalaryReport | null,
  email: string,
  updateUrl: string,
): Promise<void> {
  const transporter = createTransporter();
  const dashboardUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://job-radar-v2.vercel.app";
  const subject = report
    ? "💼 Update your salary data — help others get paid fairly"
    : "💼 Add your salary data — help others get paid fairly";

  await transporter.sendMail({
    from: `"Job Radar" <${process.env.SMTP_USER}>`,
    to: email,
    subject,
    html: buildSalaryReminderHtml(report, updateUrl, dashboardUrl),
  });
}
