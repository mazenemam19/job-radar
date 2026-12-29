import Image from "next/image";
import Link from "next/link";
import DemoJobCards from "./DemoJobCards";
import PipelineFunnel from "./PipelineFunnel";
import FeatureGrid from "./FeatureGrid";

interface LandingContentProps {
  isLoggedIn: boolean;
}

export default function LandingContent({ isLoggedIn }: LandingContentProps) {
  return (
    <div className="min-h-screen overflow-hidden bg-canvas font-sans text-ink">
      <div className="blob-1 blob-glow-accent pointer-events-none fixed -left-[10%] -top-[20%] z-0 h-[500px] w-[500px] rounded-full will-change-transform" />
      <div className="blob-2 blob-glow-accent-soft pointer-events-none fixed -bottom-[15%] -right-[5%] z-0 h-[400px] w-[400px] rounded-full will-change-transform" />

      <nav className="sticky top-0 z-50 flex h-16 items-center justify-between border-b border-line bg-canvas/80 px-8 backdrop-blur-xl">
        <div className="flex items-center gap-2 text-lg font-bold text-accent-soft">
          <Image src="/icon-192.png" alt="" width={20} height={20} className="h-5 w-5" />
          Job Radar
        </div>
        <Link
          href={isLoggedIn ? "/dashboard" : "/login"}
          className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white no-underline"
        >
          {isLoggedIn ? "Dashboard →" : "Sign in with Google →"}
        </Link>
      </nav>

      <section className="relative z-10 mx-auto max-w-[760px] px-8 pb-20 pt-24 text-center">
        <div className="mb-6 inline-block rounded-full border border-accent/25 bg-accent/10 px-4 py-1 text-[13px] font-medium text-accent-soft">
          Multi-tenant · Per-user AI · Fully configurable
        </div>

        <h1 className="m-0 mb-5 text-[clamp(36px,6vw,60px)] font-extrabold leading-[1.15] tracking-[-0.03em] text-ink-strong">
          Your personalised
          <br />
          <span className="bg-gradient-to-br from-accent to-violet bg-clip-text text-transparent">
            AI job feed
          </span>
        </h1>

        <p className="mx-auto mb-9 max-w-[520px] text-lg leading-relaxed text-muted">
          Scrapes 800+ companies across Greenhouse, Lever, Ashby and 6 other ATS platforms. Filters
          with your own Gemini prompt. Scores by your skill list. Updates twice daily.
        </p>

        <div className="flex flex-wrap justify-center gap-3.5">
          <Link
            href={isLoggedIn ? "/dashboard" : "/login"}
            className="rounded-[10px] bg-accent px-8 py-3.5 text-base font-bold text-white no-underline shadow-[0_0_40px_color-mix(in_srgb,var(--accent)_25%,transparent)] transition-transform duration-200"
          >
            {isLoggedIn ? "Go to dashboard →" : "Get started free →"}
          </Link>
          <Link
            href="/submit"
            className="rounded-[10px] border border-line bg-panel-2 px-8 py-3.5 text-base text-muted no-underline backdrop-blur-sm"
          >
            🏢 Submit your company
          </Link>
        </div>
      </section>

      <DemoJobCards />

      <PipelineFunnel />

      <FeatureGrid />

      <section className="relative z-10 bg-gradient-to-b from-transparent to-accent/10 px-8 py-20 text-center">
        <h2 className="m-0 mb-4 text-[clamp(24px,4vw,36px)] font-extrabold text-ink">
          Ready to find your next role?
        </h2>
        <p className="mx-auto mb-8 max-w-[480px] text-base text-dim">
          {isLoggedIn
            ? "Your personalised feed is waiting — head to your dashboard."
            : "Sign in with Google, add your Gemini API key, and your personalised feed is ready in 30 seconds."}
        </p>
        <Link
          href={isLoggedIn ? "/dashboard" : "/login"}
          className="inline-block rounded-xl bg-gradient-to-br from-accent to-violet px-10 py-4 text-[17px] font-bold text-white no-underline shadow-[0_0_60px_color-mix(in_srgb,var(--accent)_30%,transparent)]"
        >
          {isLoggedIn ? "Go to dashboard →" : "Sign in with Google — it's free →"}
        </Link>
      </section>

      <footer className="relative z-10 border-t border-line px-8 py-6 text-center text-xs text-faint">
        Job Radar · Built on Next.js, Supabase, Google Gemini · No ads, no data selling ·{" "}
        <Link href="/submit" className="text-dim no-underline">
          Submit your company
        </Link>
      </footer>
    </div>
  );
}
