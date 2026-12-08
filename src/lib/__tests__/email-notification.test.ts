import { describe, it, expect, vi } from "vitest";
import type { EmailCandidateJob, JobCandidateEmailInput } from "../email";

const sendMailMock = vi.fn().mockResolvedValue({ messageId: "test-123" });

vi.mock("nodemailer", () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: sendMailMock,
    })),
  },
}));

describe("sendNewScanNotificationEmail", () => {
  beforeEach(() => {
    sendMailMock.mockClear();
  });

  it("sends an email with the correct subject", async () => {
    const { sendNewScanNotificationEmail } = await import("../email");
    await sendNewScanNotificationEmail(42, "user@example.com");

    expect(sendMailMock).toHaveBeenCalledTimes(1);
    const call = sendMailMock.mock.calls[0][0];
    expect(call.to).toBe("user@example.com");
    expect(call.subject).toContain("New jobs available");
  });

  it("includes the company count in the email body", async () => {
    const { sendNewScanNotificationEmail } = await import("../email");
    await sendNewScanNotificationEmail(95, "user@example.com");

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).toContain("95 companies");
    expect(call.html).toContain("user@example.com");
  });

  it("includes a link to the dashboard", async () => {
    const { sendNewScanNotificationEmail } = await import("../email");
    await sendNewScanNotificationEmail(10, "user@example.com");

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).toContain("/dashboard");
  });

  it("does NOT include any job listings in the email", async () => {
    const { sendNewScanNotificationEmail } = await import("../email");
    await sendNewScanNotificationEmail(10, "user@example.com");

    const call = sendMailMock.mock.calls[0][0];

    expect(call.html).not.toContain("Senior Frontend Engineer");
    expect(call.html).not.toContain("total_score");
    expect(call.html).not.toContain("matched_skills");
  });
});

function candidateJob(overrides: Partial<EmailCandidateJob> = {}): EmailCandidateJob {
  return {
    title: "Senior Frontend Engineer",
    company: "Acme",
    country: "Germany",
    country_flag: "🇩🇪",
    location: "Berlin, Germany",
    url: "https://example.com/jobs/1",
    total_score: 82,
    matched_skills: ["React", "TypeScript"],
    ...overrides,
  };
}

function candidateInput(overrides: Partial<JobCandidateEmailInput> = {}): JobCandidateEmailInput {
  return {
    recipient: "user@example.com",
    jobs: [candidateJob()],
    candidateCount: 5,
    remainingCount: 0,
    aiFilterPassedCount: 0,
    hasGeminiKey: true,
    ...overrides,
  };
}

describe("sendJobCandidateEmail", () => {
  beforeEach(() => {
    sendMailMock.mockClear();
  });

  it("sends nothing when there are no candidates", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(candidateInput({ jobs: [] }));

    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it("puts the candidate count in the subject", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(
      candidateInput({ jobs: [candidateJob(), candidateJob({ title: "Other" })] }),
    );

    const call = sendMailMock.mock.calls[0][0];
    expect(call.subject).toContain("2 new candidates");
    expect(call.to).toBe("user@example.com");
  });

  it("labels the email as pre-AI-filter and shows the score, skills, and location", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(candidateInput());

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).toContain("before the AI filter");
    expect(call.html).toContain("82");
    expect(call.html).toContain("React");
    expect(call.html).toContain("TypeScript");
    expect(call.html).toContain("Berlin, Germany");
    expect(call.html).toContain("Acme");
    expect(call.html).toContain("https://example.com/jobs/1");
    expect(call.html).toContain("Apply Now");
    expect(call.html).toContain("View in feed");
  });

  it("shows the remaining count and the review-cache annotation", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(
      candidateInput({ candidateCount: 12, remainingCount: 3, aiFilterPassedCount: 4 }),
    );

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).toContain("+3 more in your feed");
    expect(call.html).toContain("4 of your 12 current candidates passed your AI filter");
  });

  it("notes the missing AI key when the user has none configured", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(candidateInput({ hasGeminiKey: false }));

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).toContain("No AI filter is configured");
  });

  it("escapes job-provided HTML in the template", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(
      candidateInput({
        jobs: [candidateJob({ title: '<script>alert("xss")</script>' })],
      }),
    );

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).not.toContain("<script>");
    expect(call.html).toContain("&lt;script&gt;");
  });

  it("omits the country suffix for unresolved postings", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(candidateInput({ jobs: [candidateJob({ country: "Unknown" })] }));

    const call = sendMailMock.mock.calls[0][0];
    expect(call.html).not.toContain("Unknown");
    expect(call.text).not.toContain("· Unknown");
  });

  it("includes a plain-text alternative", async () => {
    const { sendJobCandidateEmail } = await import("../email");
    await sendJobCandidateEmail(candidateInput());

    const call = sendMailMock.mock.calls[0][0];
    expect(call.text).toContain("Senior Frontend Engineer");
    expect(call.text).toContain("https://example.com/jobs/1");
    expect(call.text).toContain("/dashboard");
  });
});
