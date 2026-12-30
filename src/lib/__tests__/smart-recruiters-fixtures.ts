import { vi } from "vitest";
import type { ATSConfig } from "@/types";

export const baseCompany: ATSConfig = {
  name: "Lendi Group",
  slug: "LendiGroup1",
  country: "Australia",
  countryFlag: "🇦🇺",
  ats: "smartrecruiters",
};

export const ADVANCE_MS = 60_000;

export function jsonResponse(body: unknown, status = 200) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => text,
  };
}

export function htmlResponse(body = "<html><body>challenge</body></html>", status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers({ "content-type": "text/html" }),
    text: async () => body,
  };
}

export function listing(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `Role ${id}`,
    ref: `https://api.smartrecruiters.com/v1/companies/LendiGroup1/postings/${id}`,
    location: { fullLocation: "Sydney, NSW, Australia" },
    releasedDate: "2026-12-22T04:02:55.400Z",
    typeOfEmployment: { id: "permanent", label: "Full-time" },
    ...overrides,
  };
}

export function listResponse(items: unknown[]) {
  return jsonResponse({
    content: items,
    totalFound: items.length,
    limit: 100,
    offset: 0,
  });
}

export interface PagedListResponseOptions {
  pageCap?: number;
  totalFound?: number;
  limit?: number;
  offset?: number;
}

export function pagedListResponse(
  allItems: unknown[],
  url: string,
  options: PagedListResponseOptions = {},
) {
  const parsed = new URL(url);
  const requestedLimit = Number(parsed.searchParams.get("limit") ?? 100);
  const requestedOffset = Number(parsed.searchParams.get("offset") ?? 0);
  const serverLimit = Math.min(
    Number.isFinite(requestedLimit) ? requestedLimit : 100,
    options.pageCap ?? 100,
  );
  const offset = options.offset ?? (Number.isFinite(requestedOffset) ? requestedOffset : 0);
  return jsonResponse({
    content: allItems.slice(offset, offset + serverLimit),
    totalFound: options.totalFound ?? allItems.length,
    limit: options.limit ?? serverLimit,
    offset,
  });
}

export function liveShapedDetail() {
  return {
    jobAd: {
      sections: {
        companyDescription: {
          title: "Company Description",
          text: "<h2>About Lendi</h2><p>Company boilerplate that must come last.</p>",
        },
        jobDescription: {
          title: "Job Description",
          text: "<ul><li><strong>Own the vision:</strong> Build React and TypeScript products.</li></ul>",
        },
        qualifications: {
          title: "Qualifications",
          text: "<ul><li>Hands-on GraphQL experience.</li></ul>",
        },
        additionalInformation: {
          title: "Additional Information",
          text: "<p>Hybrid working across Australia.</p>",
        },
      },
    },
  };
}

export async function runFetch(
  fetchMock: ReturnType<typeof vi.fn>,
  signal?: AbortSignal,
  company: ATSConfig = baseCompany,
) {
  vi.stubGlobal("fetch", fetchMock);
  const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
  const pending = fetchSmartRecruiters({ ...company }, "global", signal);
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  return pending;
}
