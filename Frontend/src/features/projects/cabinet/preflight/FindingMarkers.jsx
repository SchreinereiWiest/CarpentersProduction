import { findingStyles } from "../../preflight/preflight-ui.js";

const priority = ["error", "warning", "notCheckable", "exception", "information"];

export default function FindingMarkers({ clusters, markerId, activeIndex, hovered, onOpen, worldPerPixel, interactive }) {
  return <g pointerEvents="none">
    {clusters.map(cluster => {
      const { key, x, y, x2, y2, entries } = cluster;
      const id = markerId(key);
      const selected = entries.find(entry => entry.index === activeIndex);
      const common = selected?.finding.severity ?? priority.find(severity => entries.some(entry => entry.finding.severity === severity));
      const { label, color, symbol } = findingStyles[common];
      const active = Boolean(selected);
      const emphasis = active || hovered === id;
      const description = entries.length === 1 ? `${label} · ${entries[0].finding.title}` : `${entries.length} Befunde · ${label}`;
      const line = x !== x2 || y !== y2;
      const activate = event => {
        event.preventDefault();
        event.stopPropagation();
        onOpen(key, event.currentTarget);
      };
      return <g key={key} id={id} role="button" aria-label={description} aria-expanded={active}
        aria-disabled={!interactive || undefined} tabIndex={interactive ? 0 : -1}
        className="group outline-none" data-preflight-marker={key} data-segment={JSON.stringify({ x, y, x2, y2 })}
        onClick={interactive ? activate : undefined}
        onKeyDown={interactive ? event => { if (event.key === "Enter" || event.key === " ") activate(event); } : undefined}>
        <title>{description}</title>
        {line && <line {...{ x1: x, y1: y, x2, y2 }} stroke={color} vectorEffect="non-scaling-stroke" strokeLinecap="round"
          className={`motion-safe:transition-[stroke-width,opacity] group-focus:[stroke-width:5] group-focus:opacity-100 ${emphasis ? "[stroke-width:5] opacity-100" : "[stroke-width:2] opacity-65"}`} />}
        <g transform={`translate(${(x + x2) / 2} ${(y + y2) / 2}) scale(${worldPerPixel})`}>
          <g className={`origin-[0_0] motion-safe:transition-[scale,opacity] group-focus:scale-150 group-focus:opacity-100 ${emphasis ? "scale-150" : "opacity-85"}`}>
            <circle r={entries.length > 1 ? 9 : 7} fill="#111827" stroke={color} strokeWidth={1.5} />
            <text textAnchor="middle" dominantBaseline="central" fill={color} fontSize={entries.length > 9 ? 8 : 10} fontWeight="bold">
              {entries.length > 1 ? entries.length : symbol}
            </text>
          </g>
        </g>
      </g>;
    })}
  </g>;
}
