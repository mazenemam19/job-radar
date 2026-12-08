import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScoredJob } from "../types";

vi.mock("@/lib/email", () => ({
  sendNewScanNotificationEmail: vi.fn().mockResolvedValue(undefined),
  sendJobCandidateEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../settings", () => ({
  resolveUserSettingsForBackground: vi.fn().mockResolvedValue({}),
  getDefaultSettings: vi.fn().mockResolvedValue({}),
}));

vi.mock("../cron/email-candidates", () => ({
  computeEmailCandidateSet: vi.fn(),
  recordEmailedCandidates: vi.fn().mockResolvedValue(undefined),
}));

import { sendNewScanNotificationEmail, sendJobCandidateEmail } from "@/lib/email";
import { computeEmailCandidateSet, recordEmailedCandidates } from "../cron/email-candidates";
import { sendScanNotifications } from "../cron/send-scan-notifications";

function makeDb(users: Array<Record<string, unknown>> | null) {
  const eq2 = vi.fn().mockResolvedValue({ data: users, error: null });
  const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
  const select = vi.fn().mockReturnValue({ eq: eq1 });
  return { from: vi.fn().mockReturnValue({ select }) };
}

function makeCandidateJob(id: string): ScoredJob {
  return {
    id,
    title: `Engineer ${id}`,
    company: "Acme",
    location: "Berlin, Germany",
    country: "Germany",
    country_flag: "🇩🇪",
    url: `https://example.com/jobs/${id}`,
    description: "React and TypeScript",
    posted_at: new Date().toISOString(),
    fetched_at: new Date().toISOString(),
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Acme",
    ats_type: "greenhouse",
    created_at: new Date().toISOString(),
    skill_match_score: 5,
    recency_score: 3,
    relocation_bonus: 0,
    total_score: 80,
    matched_skills: ["React"],
    bonus_skills: [],
    gemini_pass: true,
    gemini_reason: null,
    gemini_reviewed: false,
  } as ScoredJob;
}

const eligibleUser = {
  id: "user-1",
  email: "in@example.com",
  gemini_api_key: "key",
  user_settings: { email_alerts_enabled: true },
};

describe("sendScanNotifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(computeEmailCandidateSet).mockResolvedValue({
      jobs: [],
      candidateCount: 0,
      remainingCount: 0,
      aiFilterPassedCount: 0,
    });
  });

  it("is a no-op when no companies were scanned", async () => {
    const db = makeDb([eligibleUser]);
    const result = await sendScanNotifications(db as never, 0);

    expect(db.from).not.toHaveBeenCalled();
    expect(result.emailResults).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it("sends the candidate email and records the jobs when new candidates exist", async () => {
    const jobs = [makeCandidateJob("job-a"), makeCandidateJob("job-b")];
    vi.mocked(computeEmailCandidateSet).mockResolvedValue({
      jobs,
      candidateCount: 12,
      remainingCount: 2,
      aiFilterPassedCount: 3,
    });

    const db = makeDb([eligibleUser]);
    const result = await sendScanNotifications(db as never, 3);

    expect(sendJobCandidateEmail).toHaveBeenCalledTimes(1);
    expect(sendJobCandidateEmail).toHaveBeenCalledWith({
      recipient: "in@example.com",
      jobs,
      candidateCount: 12,
      remainingCount: 2,
      aiFilterPassedCount: 3,
      hasGeminiKey: true,
    });
    expect(recordEmailedCandidates).toHaveBeenCalledWith(expect.anything(), "user-1", [
      "job-a",
      "job-b",
    ]);
    expect(sendNewScanNotificationEmail).not.toHaveBeenCalled();
    expect(result.emailResults).toEqual([{ email: "in@example.com", sent: true }]);
  });

  it("falls back to the generic scan note when there are no new candidates", async () => {
    const db = makeDb([eligibleUser]);
    const result = await sendScanNotifications(db as never, 3);

    expect(sendJobCandidateEmail).not.toHaveBeenCalled();
    expect(sendNewScanNotificationEmail).toHaveBeenCalledWith(3, "in@example.com");
    expect(recordEmailedCandidates).not.toHaveBeenCalled();
    expect(result.emailResults).toEqual([{ email: "in@example.com", sent: true }]);
  });

  it("skips opted-out users without computing candidates", async () => {
    const db = makeDb([
      { ...eligibleUser, email: "out@example.com", user_settings: { email_alerts_enabled: false } },
      { ...eligibleUser, email: "default@example.com", user_settings: null },
    ]);

    const result = await sendScanNotifications(db as never, 3);

    expect(computeEmailCandidateSet).toHaveBeenCalledTimes(1);
    expect(sendNewScanNotificationEmail).toHaveBeenCalledTimes(1);
    expect(sendNewScanNotificationEmail).toHaveBeenCalledWith(3, "default@example.com");
    expect(result.emailResults).toHaveLength(1);
  });

  it("sends only the generic note once the time budget is exceeded", async () => {
    const db = makeDb([eligibleUser]);
    const result = await sendScanNotifications(db as never, 3, Date.now() - 1);

    expect(computeEmailCandidateSet).not.toHaveBeenCalled();
    expect(sendNewScanNotificationEmail).toHaveBeenCalledWith(3, "in@example.com");
    expect(result.emailResults).toEqual([{ email: "in@example.com", sent: true }]);
  });

  it("records a failed send as an error without stopping the rest", async () => {
    const db = makeDb([
      { ...eligibleUser, id: "user-fail", email: "fails@example.com" },
      { ...eligibleUser, id: "user-ok", email: "ok@example.com" },
    ]);

    vi.mocked(sendJobCandidateEmail).mockRejectedValueOnce(new Error("smtp down"));
    vi.mocked(computeEmailCandidateSet).mockResolvedValue({
      jobs: [makeCandidateJob("job-a")],
      candidateCount: 1,
      remainingCount: 0,
      aiFilterPassedCount: 0,
    });

    const result = await sendScanNotifications(db as never, 2);

    expect(result.errors).toEqual(["Email failed for fails@example.com: smtp down"]);
    expect(result.emailResults).toContainEqual({ email: "ok@example.com", sent: true });
  });

  it("returns empty results when there are no eligible users", async () => {
    const db = makeDb([]);
    const result = await sendScanNotifications(db as never, 5);

    expect(sendNewScanNotificationEmail).not.toHaveBeenCalled();
    expect(result.emailResults).toEqual([]);
  });
});
