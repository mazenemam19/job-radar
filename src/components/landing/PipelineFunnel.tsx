const PIPELINE_STAGES = [
  { label: "847", sub: "fetched from\n95 companies", color: "var(--funnel-1)" },
  { label: "312", sub: "after\ndate filter", color: "var(--funnel-2)" },
  { label: "89", sub: "after your\nsettings", color: "var(--funnel-4)" },
  { label: "23", sub: "after your\nGemini filter", color: "var(--funnel-6)" },
];

export default function PipelineFunnel() {
  return (
    <section className="relative z-10 border-y border-line bg-panel/60 px-8 py-16 text-center backdrop-blur-xl">
      <div className="mb-2 text-xs uppercase tracking-widest text-faint">Pipeline transparency</div>
      <h2 className="m-0 mb-10 text-[clamp(20px,3vw,28px)] font-bold text-ink">
        See exactly what happened to every job
      </h2>
      <div className="flex flex-wrap items-center justify-center gap-0">
        {PIPELINE_STAGES.map((stage, i) => (
          <div key={i} className="flex items-center">
            {i > 0 && <div className="px-2 text-2xl text-faint">→</div>}
            <div
              className="funnel-node flex min-w-[110px] flex-col items-center rounded-2xl bg-panel/80 px-4 py-5 backdrop-blur-md will-change-transform"
              style={{
                border: `1px solid color-mix(in srgb, ${stage.color} 19%, transparent)`,
              }}
            >
              <div
                className="flex h-[72px] w-[72px] items-center justify-center rounded-full text-[22px] font-extrabold"
                style={{
                  border: `2px solid ${stage.color}`,
                  background: `color-mix(in srgb, ${stage.color} 6%, transparent)`,
                  color: stage.color,
                }}
              >
                {stage.label}
              </div>
              <div className="mt-2.5 whitespace-pre-line text-center text-[11px] leading-tight text-dim">
                {stage.sub}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
