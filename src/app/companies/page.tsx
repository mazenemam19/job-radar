import Link from "next/link";
import { loadPublicFeaturedCompanies } from "@/lib/featured-companies";
import { companyDirectoryRemovalMailto } from "@/lib/public-contact";

export const dynamic = "force-dynamic";

export default async function CompaniesPage() {
  const { companies, error } = await loadPublicFeaturedCompanies();

  if (error) {
    console.error("[companies:page]", error.message);
  }

  return (
    <main className="min-h-screen bg-canvas px-6 py-12 text-ink sm:px-10">
      <div className="mx-auto max-w-4xl">
        <div className="mb-12 flex items-center justify-between gap-6">
          <Link href="/" className="text-sm font-semibold text-accent-ink no-underline">
            ← Job Radar
          </Link>
          <span className="text-xs text-dim">Public company directory</span>
        </div>

        <section aria-labelledby="featured-companies-heading">
          <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-accent-soft">
            Featured employers
          </p>
          <h1 id="featured-companies-heading" className="mb-4 text-4xl font-bold tracking-tight">
            Companies hiring through Job Radar
          </h1>
          <p className="max-w-2xl text-base leading-7 text-muted">
            This opt-in directory highlights employers whose career pages Job Radar monitors.
            Listings show only public company and location information.
          </p>
        </section>

        {error ? (
          <p
            role="status"
            className="mt-12 rounded-xl border border-danger/50 bg-danger/10 p-5 text-danger"
          >
            The company directory is temporarily unavailable. Please try again later.
          </p>
        ) : companies.length === 0 ? (
          <p className="mt-12 rounded-xl border border-line bg-panel p-8 text-muted">
            No companies are featured yet. Check back soon.
          </p>
        ) : (
          <ul
            className="mt-12 grid list-none gap-4 p-0 sm:grid-cols-2"
            aria-label="Featured companies"
          >
            {companies.map((company) => (
              <li key={company.id} className="rounded-xl border border-line bg-panel p-6">
                <h2 className="m-0 text-lg font-semibold text-ink">{company.name}</h2>
                <p className="mb-0 mt-3 text-sm text-muted">
                  {company.country_flag} {company.city ? `${company.city}, ` : ""}
                  {company.country}
                </p>
              </li>
            ))}
          </ul>
        )}

        <section
          aria-labelledby="company-removal-heading"
          className="mt-12 rounded-xl border border-line bg-panel p-6"
        >
          <h2 id="company-removal-heading" className="m-0 text-lg font-semibold text-ink">
            Is this your company?
          </h2>
          <p className="mb-0 mt-3 max-w-2xl text-sm leading-6 text-muted">
            If your company appears in this directory and you want it removed, contact us by email.
            Job Radar does not store or track your request.
          </p>
          <a
            href={companyDirectoryRemovalMailto()}
            className="mt-4 inline-block text-sm font-semibold text-accent-ink"
          >
            Request company removal by email
          </a>
        </section>
      </div>
    </main>
  );
}
