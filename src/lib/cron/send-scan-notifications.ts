import type { createAdminClient } from "../supabase/admin";
import { getDefaultSettings, resolveUserSettingsForBackground } from "../settings";
import { computeEmailCandidateSet, recordEmailedCandidates } from "./email-candidates";
import type { EmailSendResult } from "../types";

type AdminDb = ReturnType<typeof createAdminClient>;

export interface SendScanNotificationsResult {
  emailResults: EmailSendResult[];
  errors: string[];
}

/**
 * Sends each eligible user their job-alert email: new pre-Gemini candidates
 * (scored, capped, deduped against `user_emailed_job_candidates`), or — when
 * nothing is new — the generic scan-complete note. No-op if no companies were
 * scanned this run.
 *
 * `deadlineAt` bounds the per-user candidate computation: once the cron's
 * time budget is exceeded, remaining users get the lightweight generic note
 * instead of a full pipeline run, so the email phase can't overrun the route.
 */
export async function sendScanNotifications(
  db: AdminDb,
  companiesScanned: number,
  deadlineAt?: number,
): Promise<SendScanNotificationsResult> {
  const emailResults: EmailSendResult[] = [];
  const errors: string[] = [];

  if (companiesScanned <= 0) return { emailResults, errors };

  const { data: eligibleUsers } = await db
    .from("user_profiles")
    .select("id, email, gemini_api_key, user_settings(email_alerts_enabled)")
    .eq("is_active", true)
    .eq("onboarding_complete", true);

  if (!eligibleUsers?.length) {
    console.log("[cron email] 0 eligible users for scan notification");
    return { emailResults, errors };
  }

  const { sendNewScanNotificationEmail, sendJobCandidateEmail } = await import("@/lib/email");
  const sharedDefaults = await getDefaultSettings();

  for (const raw of eligibleUsers) {
    const u = raw as Record<string, unknown>;
    const settings = u.user_settings as { email_alerts_enabled: boolean | null } | null;
    const emailAlertsEnabled = settings?.email_alerts_enabled ?? true;

    if (!emailAlertsEnabled || !u.email) {
      console.log(
        `[cron email] ⊘ skipped ${u.email ?? "(no email)"} (alerts disabled=${!emailAlertsEnabled})`,
      );
      continue;
    }

    const email = u.email as string;

    try {
      if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
        console.log(`[cron email] ⊘ time budget exceeded — generic note only for ${email}`);
        await sendNewScanNotificationEmail(companiesScanned, email);
        emailResults.push({ email, sent: true });
        continue;
      }

      const userId = u.id as string;
      const resolvedSettings = await resolveUserSettingsForBackground(userId, sharedDefaults);
      const candidateSet = await computeEmailCandidateSet(db, userId, resolvedSettings);

      if (candidateSet.jobs.length === 0) {
        console.log(`[cron email] → no new candidates for ${email} — sending scan note`);
        await sendNewScanNotificationEmail(companiesScanned, email);
      } else {
        console.log(
          `[cron email] → sending ${candidateSet.jobs.length} candidates to ${email} ` +
            `(${candidateSet.candidateCount} current candidates, +${candidateSet.remainingCount} beyond cap)`,
        );
        await sendJobCandidateEmail({
          recipient: email,
          jobs: candidateSet.jobs,
          candidateCount: candidateSet.candidateCount,
          remainingCount: candidateSet.remainingCount,
          aiFilterPassedCount: candidateSet.aiFilterPassedCount,
          hasGeminiKey: Boolean(u.gemini_api_key),
        });
        await recordEmailedCandidates(
          db,
          userId,
          candidateSet.jobs.map((job) => job.id),
        );
      }

      console.log(`[cron email] ✓ sent to ${email}`);
      emailResults.push({ email, sent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[cron email] ✗ failed for ${email}: ${msg}`);
      emailResults.push({ email, sent: false, error: msg });
      errors.push(`Email failed for ${email}: ${msg}`);
    }
  }

  console.log(
    `[cron email] summary: ${emailResults.filter((r) => r.sent).length} sent, ${emailResults.filter((r) => !r.sent).length} failed`,
  );

  return { emailResults, errors };
}
