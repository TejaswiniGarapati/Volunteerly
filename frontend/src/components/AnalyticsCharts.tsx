import React from 'react';

export function KpiCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'sage' | 'amber' | 'rose' | 'slate';
}) {
  const accent =
    tone === 'sage'
      ? 'text-[#2F5C3D]'
      : tone === 'amber'
        ? 'text-[#92400E]'
        : tone === 'rose'
          ? 'text-[#991B1B]'
          : tone === 'slate'
            ? 'text-[#334155]'
            : 'text-ink-primary';

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-4 flex flex-col justify-between gap-1">
      <div className="text-[11px] font-medium uppercase tracking-wide text-ink-secondary">
        {label}
      </div>
      <div className={`text-2xl font-semibold tabular-nums leading-tight ${accent}`}>
        {value}
      </div>
      {hint && <div className="text-[11px] text-ink-secondary">{hint}</div>}
    </div>
  );
}

export function HorizontalBarChart({
  title,
  items,
  emptyText = 'No data available yet.',
  barColor = '#4A7C59',
}: {
  title: string;
  items: Array<{label: string; value: number; subLabel?: string}>;
  emptyText?: string;
  barColor?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
      <h4 className="text-sm font-semibold text-ink-primary">{title}</h4>
      {items.length === 0 ? (
        <p className="text-xs text-ink-secondary py-4">{emptyText}</p>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => {
            const pct = Math.max(item.value > 0 ? 3 : 0, Math.round((item.value / max) * 100));
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-ink-primary truncate">{item.label}</span>
                  <span className="tabular-nums text-ink-secondary shrink-0">
                    {item.value}
                    {item.subLabel ? ` · ${item.subLabel}` : ''}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-surface-muted overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{width: `${pct}%`, backgroundColor: barColor}}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MiniColumnTrendChart({
  title,
  items,
  unit = '',
  emptyText = 'No trend records in this range.',
  barColor = '#4A7C59',
}: {
  title: string;
  items: Array<{label: string; value: number; secondary?: string}>;
  unit?: string;
  emptyText?: string;
  barColor?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
      <h4 className="text-sm font-semibold text-ink-primary">{title}</h4>
      {items.length === 0 ? (
        <p className="text-xs text-ink-secondary py-4">{emptyText}</p>
      ) : (
        <div className="overflow-x-auto pb-1">
          <div className="flex items-end gap-2.5 min-w-max pt-4">
            {items.map((item) => {
              const barPx = item.value > 0 ? Math.max(8, Math.round((item.value / max) * 96)) : 2;
              return (
                <div
                  key={item.label}
                  className="flex flex-col items-center gap-1 min-w-[46px]"
                  title={`${item.label}: ${item.value}${unit}${item.secondary ? ` (${item.secondary})` : ''}`}
                >
                  <span className="text-[10px] font-medium tabular-nums text-ink-primary">
                    {item.value}
                    {unit}
                  </span>
                  <div className="h-[98px] flex items-end">
                    <svg width="26" height={barPx} aria-hidden="true">
                      <rect
                        width="26"
                        height={barPx}
                        rx="4"
                        fill={item.value > 0 ? barColor : '#E2E2DC'}
                      />
                    </svg>
                  </div>
                  <span className="text-[10px] text-ink-secondary font-mono">{item.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function FunnelChart({
  title,
  stages,
}: {
  title: string;
  stages: Array<{label: string; value: number; color: string}>;
}) {
  const max = Math.max(1, ...stages.map((s) => s.value));
  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
      <h4 className="text-sm font-semibold text-ink-primary">{title}</h4>
      <div className="space-y-2">
        {stages.map((stage) => {
          const widthPct = stage.value > 0 ? Math.max(6, Math.round((stage.value / max) * 100)) : 0;
          return (
            <div key={stage.label} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-ink-primary font-medium">{stage.label}</span>
                <span className="tabular-nums font-semibold text-ink-primary">{stage.value}</span>
              </div>
              <div className="h-3 w-full rounded bg-surface-muted overflow-hidden">
                <div
                  className="h-full rounded transition-all"
                  style={{width: `${widthPct}%`, backgroundColor: stage.color}}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SplitRatioBar({
  title,
  leftLabel,
  leftValue,
  rightLabel,
  rightValue,
  leftColor = '#4A7C59',
  rightColor = '#8E9B90',
}: {
  title: string;
  leftLabel: string;
  leftValue: number;
  rightLabel: string;
  rightValue: number;
  leftColor?: string;
  rightColor?: string;
}) {
  const total = leftValue + rightValue;
  const leftPct = total > 0 ? Math.round((leftValue / total) * 100) : 50;
  const rightPct = total > 0 ? 100 - leftPct : 50;

  return (
    <div className="bg-surface border border-border-subtle rounded-xl p-5 space-y-3">
      <h4 className="text-sm font-semibold text-ink-primary">{title}</h4>
      {total === 0 ? (
        <p className="text-xs text-ink-secondary py-2">No participant data recorded yet.</p>
      ) : (
        <>
          <div className="h-4 w-full rounded-full overflow-hidden flex bg-surface-muted">
            <div style={{width: `${leftPct}%`, backgroundColor: leftColor}} />
            <div style={{width: `${rightPct}%`, backgroundColor: rightColor}} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <span
                className="inline-block w-2.5 h-2.5 rounded-sm"
                style={{backgroundColor: leftColor}}
              />
              <span className="text-ink-secondary">
                {leftLabel}: <strong className="text-ink-primary tabular-nums">{leftValue}</strong> ({leftPct}%)
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="inline-block w-2.5 h-2.5 rounded-sm"
                style={{backgroundColor: rightColor}}
              />
              <span className="text-ink-secondary">
                {rightLabel}: <strong className="text-ink-primary tabular-nums">{rightValue}</strong> ({rightPct}%)
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
