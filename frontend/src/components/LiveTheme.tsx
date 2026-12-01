'use client';

export default function LiveTheme() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Subtle architectural coordinate grid */}
      <div className="absolute inset-0 bg-grid-architect [mask-image:radial-gradient(ellipse_75%_60%_at_50%_15%,#000_25%,transparent_100%)] opacity-80" />

      {/* Top spotlight radial gradient */}
      <div
        className="absolute -top-48 left-1/2 -translate-x-1/2 h-[540px] w-[960px] rounded-full blur-[120px] opacity-40"
        style={{
          background:
            'radial-gradient(circle, rgba(99, 102, 241, 0.36) 0%, rgba(139, 92, 246, 0.18) 45%, transparent 75%)',
        }}
      />

      {/* Secondary cool cyan accent glow */}
      <div
        className="absolute top-[38%] -right-32 h-[420px] w-[420px] rounded-full blur-[130px] opacity-25"
        style={{
          background: 'radial-gradient(circle, rgba(6, 182, 212, 0.28) 0%, transparent 70%)',
        }}
      />
    </div>
  );
}
