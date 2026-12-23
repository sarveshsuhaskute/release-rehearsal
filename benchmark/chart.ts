/** Draws horizontal bar charts as plain SVG files. */

export interface Series {
  name: string;
  colour: string;
}

export interface Row {
  label: string;
  /** One value per series. */
  values: number[];
  /** Text at the end of each bar; by default the value. */
  texts?: string[];
}

const INK = '#191919';
const MUTED = '#666666';
const BAR = 11;
const GAP = 2;
const LEFT = 250;
const PLOT = 480;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function niceStep(max: number): number {
  const raw = max / 5;
  const power = 10 ** Math.floor(Math.log10(raw));
  return Math.max(1, [1, 2, 5, 10].find((m) => m * power >= raw)! * power);
}

/** A bar with a square start at the baseline and a rounded end. */
function bar(x: number, y: number, width: number, colour: string, title: string): string {
  if (width <= 0) return '';
  const r = Math.min(4, width, BAR / 2);
  return `<path d="M${x} ${y}h${(width - r).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}v${BAR - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${(width - r).toFixed(1)}z" fill="${colour}"><title>${esc(title)}</title></path>`;
}

export function barChart(o: { title: string; subtitle: string; unit: string; series: Series[]; rows: Row[]; max?: number }): string {
  const max = o.max ?? Math.max(1, ...o.rows.flatMap((r) => r.values));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const scale = (v: number) => (v / top) * PLOT;
  const rowHeight = o.series.length * (BAR + GAP) + 14;
  const legend = o.series.length > 1;
  const start = legend ? 104 : 78;
  const height = start + o.rows.length * rowHeight + 44;
  const width = LEFT + PLOT + 90;
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" role="img" aria-label="${esc(`${o.title}. ${o.subtitle}`)}">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text x="24" y="32" font-size="18" font-weight="600" fill="${INK}">${esc(o.title)}</text>`,
    `<text x="24" y="54" font-size="13" fill="${MUTED}">${esc(o.subtitle)}</text>`,
  ];
  if (legend) {
    let x = 24;
    for (const s of o.series) {
      out.push(`<rect x="${x}" y="70" width="12" height="12" rx="2" fill="${s.colour}"/><text x="${x + 18}" y="81" font-size="13" fill="${INK}">${esc(s.name)}</text>`);
      x += 40 + s.name.length * 7.2;
    }
  }
  const bottom = start + o.rows.length * rowHeight;
  for (let v = 0; v <= top; v += step) {
    const x = LEFT + scale(v);
    out.push(`<line x1="${x}" y1="${start - 6}" x2="${x}" y2="${bottom}" stroke="${v === 0 ? '#9a9a9a' : '#e4e4e4'}"/><text x="${x}" y="${bottom + 18}" font-size="12" fill="${MUTED}" text-anchor="middle">${v}</text>`);
  }
  out.push(`<text x="${LEFT + PLOT}" y="${bottom + 36}" font-size="12" fill="${MUTED}" text-anchor="end">${esc(o.unit)}</text>`);
  o.rows.forEach((row, i) => {
    const y = start + i * rowHeight + 4;
    out.push(`<text x="${LEFT - 12}" y="${y + (o.series.length * (BAR + GAP)) / 2 + 4}" font-size="13" fill="${INK}" text-anchor="end">${esc(row.label)}</text>`);
    row.values.forEach((v, k) => {
      const by = y + k * (BAR + GAP);
      const text = row.texts?.[k] ?? String(v);
      out.push(bar(LEFT, by, scale(v), o.series[k]!.colour, `${row.label}, ${o.series[k]!.name}: ${text}`));
      out.push(`<text x="${LEFT + scale(v) + 6}" y="${by + BAR - 1.5}" font-size="11" fill="${INK}">${esc(text)}</text>`);
    });
  });
  out.push('</svg>');
  return `${out.filter(Boolean).join('\n')}\n`;
}
