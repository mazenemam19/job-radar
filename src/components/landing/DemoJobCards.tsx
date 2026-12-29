const DEMO_JOBS = [
  {
    title: "Senior Frontend Engineer",
    company: "Vercel",
    flag: "🇺🇸",
    hq: "🇺🇸",
    score: 94,
    skills: ["React", "Next.js", "TypeScript"],
    mode: "global" as const,
  },
  {
    title: "React Developer",
    company: "N26",
    flag: "🇩🇪",
    hq: "🇩🇪",
    score: 87,
    skills: ["React", "TypeScript", "CSS"],
    mode: "global" as const,
  },
  {
    title: "Senior UI Engineer",
    company: "Spotify",
    flag: "🇩🇪",
    hq: "🇸🇪",
    score: 82,
    skills: ["React", "Redux", "TypeScript"],
    mode: "global" as const,
  },
  {
    title: "Frontend Lead",
    company: "Paymob",
    flag: "🇪🇬",
    hq: "🇪🇬",
    score: 79,
    skills: ["React", "JavaScript", "Sass"],
    mode: "local" as const,
  },
];

const MODE_COLOR: Record<string, string> = { global: "var(--amber)", local: "var(--green)" };

export default function DemoJobCards() {
  return (
    <section className="relative z-10 mx-auto max-w-[800px] px-8 pb-20">
      <div className="mb-7 text-center text-xs uppercase tracking-widest text-faint">
        Sample from today&apos;s feed
      </div>
      <div className="[perspective:1000px]">
        {DEMO_JOBS.map((job, i) => (
          <div
            key={i}
            className="demo-card mb-3 rounded-xl border border-line bg-panel/70 px-5 py-4 shadow-[0_4px_24px_rgba(0,0,0,0.4)] backdrop-blur-xl will-change-transform"
            style={{ borderLeft: `3px solid ${MODE_COLOR[job.mode]}` }}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[15px] font-semibold text-ink">{job.title}</div>
                <div className="mt-0.5 text-[13px] text-dim">
                  {job.company} · {job.flag} · HQ {job.hq}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {job.skills.map((s) => (
                    <span
                      key={s}
                      className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent-soft"
                    >
                      {s}
                    </span>
                  ))}
                </div>
              </div>
              <div
                className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full"
                style={{
                  background: `conic-gradient(${MODE_COLOR[job.mode]} ${job.score * 3.6}deg, var(--surface-2) 0deg)`,
                }}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-panel text-[13px] font-bold text-ink">
                  {job.score}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 text-center text-xs text-faint">
        Sign in to see real matches filtered for your own skills and preferences
      </div>
    </section>
  );
}
