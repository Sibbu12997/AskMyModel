// GENERATED from visual-shared/src/charts.ts by visual-shared/sync.js. Do not edit here: edit the shared copy, then run "node visual-shared/sync.js".
"use strict";

// Charts under an answer: KPI tiles, bars, bars up/down from zero, a line or area over time, a donut,
// a gauge (actual vs target), stacked columns (each period's total split by member), a ribbon (ranking
// over time), a gantt (start to end per row) and a decomposition tree. What to draw is decided by the bridge from the answer's shape (code, not the AI);
// every value comes with its display text, so business numbers are never re-formatted here (axis ticks
// may be shortened). Drawn with plain DOM/SVG. Specs are checked before drawing: anything malformed
// draws nothing and the text answer stands; a drawing error is logged, never thrown.

export interface ChartPoint { label: string; value: number | null; display: string; full?: string; share?: number; partial?: boolean }
export interface ChartTile { label: string; value: string; full?: string; sub?: string; delta?: { text: string; dir: "up" | "down" | "flat" }; meter?: number; better?: "lower" | "higher" }
export interface ChartSeries { name: string; emphasis: boolean; points: ChartPoint[] }
export interface RibbonSeries { name: string; values: Array<number | null>; displays: string[] }
// A waterfall bar: "total" is a level (start, end, a subtotal), drawn from zero; "delta" a change, drawn from
// the level before it. other: the changes of several members added up ("Other areas (12)").
export interface WaterfallItem { label: string; value: number; display: string; kind: "total" | "delta"; other?: boolean }
export interface ColumnSeries extends RibbonSeries { other?: boolean }
export interface GanttTask { label: string; start: string; end: string; group?: string; progress?: number; status?: string }
export interface TreeNode { label: string; value: number; display: string; full?: string; children?: TreeNode[] }
type Unit = "number" | "percent" | undefined;

export interface KpiSpec { type: "kpi"; title?: string; tiles: ChartTile[] }
export interface BarSpec {
    type: "bar" | "diverging"; title?: string; unit?: Unit; items: ChartPoint[];
    prefer?: "pie"; whole?: { rest: number; restLabel?: string } | null; ordered?: boolean;
    total?: number;   // members in the whole answer (more than the chart may show)
}
export interface TrendSpec { type: "line" | "area"; title?: string; unit?: Unit; stacked?: boolean; series: ChartSeries[] }
export interface GaugeSpec {
    type: "gauge"; title?: string; unit?: Unit; label: string; value: number; display: string; full?: string;
    target?: { value: number; display: string; full?: string; label?: string }; min?: number; max?: number;
}
export interface RibbonSpec { type: "ribbon"; title?: string; unit?: Unit; measure?: string; periods: string[]; series: RibbonSeries[] }
export interface WaterfallSpec { type: "waterfall"; title?: string; unit?: Unit; items: WaterfallItem[] }
export interface ColumnSpec { type: "column"; title?: string; unit?: Unit; periods: string[]; series: ColumnSeries[]; totals: { values: Array<number | null>; displays: string[] } }
export interface GanttSpec { type: "gantt"; title?: string; tasks: GanttTask[]; dropped?: number; total?: number }
export interface TreeSpec {
    type: "tree"; title?: string; unit?: Unit; measure: string; total: { value: number; display: string; full?: string };
    levels: string[]; root: TreeNode[]; partial?: { shown: number; total: number } | null;
}
export type ChartSpec = KpiSpec | BarSpec | TrendSpec | GaugeSpec | RibbonSpec | ColumnSpec | GanttSpec | TreeSpec | WaterfallSpec;

export type PieMode = "small" | "shares" | "never";
export type KpiValue = "both" | "short" | "full";
export type LegendValues = "percent" | "value" | "both";
export interface AllowedCharts { area: boolean; gauge: boolean; ribbon: boolean; gantt: boolean; tree: boolean; donut: boolean; column: boolean; waterfall: boolean }
export interface ChartOptions {
    main: string;                          // single-series color
    context: string;                       // de-emphasized series / "Other"
    sliceColor: (label: string) => string; // report theme color that follows the member
    highContrast?: boolean;                // one ink for everything: no per-member colors to keep apart
    surface: string;                       // bubble background (gaps between slices)
    pieMode: PieMode;
    kpiValue: KpiValue;                    // card number: short (82.5M), exact, or both
    maxBars: number;
    showValues: boolean;
    lineHeight: number;
    donut: { labels: boolean; legendValues: LegendValues; legendBottom: boolean; inner: number };
    gauge: { color: string; target: string; minMax: boolean };
    trend: { points: boolean; areaOpacity: number };
    ribbonMax: number;
    gantt: { rowHeight: number; progress: boolean };
    treePercent: boolean;
    allow: AllowedCharts;
    tooltip: Tooltip;
    // a bar that can be opened (click to look inside it): which labels, and what to do
    pickable?: (label: string) => boolean;
    onPick?: (label: string, from: HTMLElement) => void;
}

// The chart types this visual can draw (sent to the bridge, minus the ones switched off). "donut" is not a
// spec type (a bar spec drawn as a donut): it tells the bridge whether a donut that is asked for can be drawn.
export const CHART_TYPES = ["kpi", "bar", "line", "diverging", "area", "gauge", "ribbon", "gantt", "tree", "column", "waterfall", "donut"];

const SVG = "http://www.w3.org/2000/svg";
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
};
const div = (className: string, text = ""): HTMLDivElement => {
    const node = document.createElement("div");
    node.className = className;
    if (text) node.textContent = text;
    return node;
};
const svgText = (text: string, attrs: Record<string, string | number>): SVGTextElement => {
    const t = svg("text", attrs);
    t.textContent = text;
    return t;
};
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
// rough width of a short label in px (no layout needed): good enough to decide whether it fits
const textWidth = (text: string, size = 10): number => text.length * size * 0.58;
const warn = (what: string, error: unknown): void => { try { console.warn(`Ask My Model: ${what}`, error); } catch { /* no console */ } };

// ------------------------------------------------------------------ reading a spec defensively
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === "string";
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const optStr = (x: unknown): string | undefined => (isStr(x) && x ? x : undefined);
const unitOf = (x: unknown): Unit => (x === "percent" ? "percent" : x === "number" ? "number" : undefined);
const MAX_TREE_NODES = 20000;

function readPoint(x: unknown, unit: Unit): ChartPoint | null {
    if (!isObj(x) || !isStr(x.label)) return null;
    if (x.value !== null && !isNum(x.value)) return null;
    const value = x.value as number | null;
    const display = isStr(x.display) ? x.display : value === null ? "–" : short(value, unit);
    return {
        label: x.label, value, display,
        ...(optStr(x.full) ? { full: x.full as string } : {}),
        ...(isNum(x.share) ? { share: x.share } : {}),
        ...(x.partial === true ? { partial: true } : {})
    };
}
function readPoints(x: unknown, unit: Unit): ChartPoint[] | null {
    if (!Array.isArray(x)) return null;
    const out: ChartPoint[] = [];
    for (const p of x) { const r = readPoint(p, unit); if (!r) return null; out.push(r); }
    return out;
}
// "YYYY-MM-DD" -> days since 1970 (UTC), or null when it is not a real date
export function dayNumber(x: unknown): number | null {
    if (!isStr(x)) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x);
    if (!m) return null;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const t = Date.UTC(y, mo - 1, d);
    const back = new Date(t);
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
    return Math.round(t / 86400000);
}
function readTree(x: unknown, depth: number, budget: { n: number }): TreeNode[] | null {
    if (!Array.isArray(x) || depth > 6) return null;
    const out: TreeNode[] = [];
    for (const n of x) {
        if (--budget.n < 0) return null;
        if (!isObj(n) || !isStr(n.label) || !isNum(n.value)) return null;
        const node: TreeNode = { label: n.label, value: n.value, display: isStr(n.display) ? n.display : short(n.value, undefined) };
        if (optStr(n.full)) node.full = n.full as string;
        if (n.children !== undefined && n.children !== null) {
            const kids = readTree(n.children, depth + 1, budget);
            if (!kids) return null;
            if (kids.length) node.children = kids;
        }
        out.push(node);
    }
    return out.sort((a, b) => b.value - a.value);
}

// A checked copy of the bridge's chart spec, or null (unknown type or malformed: no chart, no error).
export function readChart(x: unknown): ChartSpec | null {
    try {
        if (!isObj(x) || !isStr(x.type)) return null;
        const title = optStr(x.title), unit = unitOf(x.unit);
        const base = { ...(title ? { title } : {}), ...(unit ? { unit } : {}) };
        switch (x.type) {
            case "kpi": {
                if (!Array.isArray(x.tiles) || !x.tiles.length) return null;
                const tiles: ChartTile[] = [];
                for (const t of x.tiles) {
                    if (!isObj(t) || !isStr(t.label) || !isStr(t.value)) return null;
                    const tile: ChartTile = { label: t.label, value: t.value };
                    if (optStr(t.full)) tile.full = t.full as string;
                    if (optStr(t.sub)) tile.sub = t.sub as string;
                    if (isObj(t.delta) && isStr(t.delta.text) && ["up", "down", "flat"].includes(String(t.delta.dir))) tile.delta = { text: t.delta.text, dir: t.delta.dir as "up" | "down" | "flat" };
                    if (isNum(t.meter)) tile.meter = t.meter;
                    if (t.better === "lower" || t.better === "higher") tile.better = t.better;
                    tiles.push(tile);
                }
                return { type: "kpi", ...(title ? { title } : {}), tiles };
            }
            case "bar": case "diverging": {
                const items = readPoints(x.items, unit);
                if (!items) return null;
                const spec: BarSpec = { type: x.type, ...base, items };
                if (x.prefer === "pie") spec.prefer = "pie";
                if (isObj(x.whole) && isNum(x.whole.rest)) spec.whole = { rest: x.whole.rest, ...(optStr(x.whole.restLabel) ? { restLabel: x.whole.restLabel as string } : {}) };
                if (x.ordered === true) spec.ordered = true;
                if (isNum(x.total)) spec.total = x.total;
                return spec;
            }
            case "line": case "area": {
                if (!Array.isArray(x.series) || !x.series.length) return null;
                const series: ChartSeries[] = [];
                for (const s of x.series) {
                    if (!isObj(s)) return null;
                    const points = readPoints(s.points, unit);
                    if (!points) return null;
                    series.push({ name: isStr(s.name) ? s.name : "", emphasis: s.emphasis !== false, points });
                }
                return { type: x.type, ...base, ...(x.type === "area" && x.stacked === true ? { stacked: true } : {}), series };
            }
            case "gauge": {
                if (!isNum(x.value) || !isStr(x.display)) return null;
                const spec: GaugeSpec = { type: "gauge", ...base, label: isStr(x.label) ? x.label : "", value: x.value, display: x.display };
                if (optStr(x.full)) spec.full = x.full as string;
                if (x.target !== undefined && x.target !== null) {
                    const t = x.target;
                    if (!isObj(t) || !isNum(t.value) || !isStr(t.display)) return null;
                    spec.target = { value: t.value, display: t.display, ...(optStr(t.full) ? { full: t.full as string } : {}), ...(optStr(t.label) ? { label: t.label as string } : {}) };
                }
                if (x.min !== undefined && x.min !== null) { if (!isNum(x.min)) return null; spec.min = x.min; }
                if (x.max !== undefined && x.max !== null) { if (!isNum(x.max)) return null; spec.max = x.max; }
                if (spec.min !== undefined && spec.max !== undefined && spec.max <= spec.min) return null;
                return spec;
            }
            case "ribbon": {
                if (!Array.isArray(x.periods) || x.periods.length < 2 || !x.periods.every(isStr)) return null;
                if (!Array.isArray(x.series) || x.series.length < 2) return null;
                const P = x.periods.length;
                const series: RibbonSeries[] = [];
                for (const s of x.series) {
                    if (!isObj(s) || !isStr(s.name) || !Array.isArray(s.values) || s.values.length !== P) return null;
                    if (!s.values.every(v => v === null || isNum(v))) return null;
                    const values = s.values as Array<number | null>;
                    const ds = Array.isArray(s.displays) ? s.displays : [];
                    series.push({ name: s.name, values, displays: values.map((v, i) => (isStr(ds[i]) ? ds[i] as string : v === null ? "–" : short(v, unit))) });
                }
                return { type: "ribbon", ...base, ...(optStr(x.measure) ? { measure: x.measure as string } : {}), periods: x.periods as string[], series };
            }
            case "column": {
                if (!Array.isArray(x.periods) || x.periods.length < 2 || !x.periods.every(isStr)) return null;
                // (one series: the columns of one breakdown, asked for by name)
                if (!Array.isArray(x.series) || x.series.length < 1 || x.series.length > 12) return null;
                const P = x.periods.length;
                const values = (v: unknown): Array<number | null> | null => (Array.isArray(v) && v.length === P && v.every(e => e === null || (isNum(e) && e >= 0)) ? v as Array<number | null> : null);
                const texts = (d: unknown, vs: Array<number | null>): string[] => vs.map((v, i) => (Array.isArray(d) && isStr(d[i]) ? d[i] as string : v === null ? "–" : short(v, unit)));
                const series: ColumnSeries[] = [];
                for (const s of x.series) {
                    if (!isObj(s) || !isStr(s.name)) return null;
                    const vs = values(s.values);
                    if (!vs) return null;   // (a negative part is not a part of a whole: nothing drawn)
                    series.push({ name: s.name, values: vs, displays: texts(s.displays, vs), ...(s.other === true ? { other: true } : {}) });
                }
                // the column totals: the bridge's, else the sum of the segments
                const sums = x.periods.map((_, p) => { const vs = series.map(e => e.values[p]).filter((v): v is number => v !== null); return vs.length ? vs.reduce((t, v) => t + v, 0) : null; });
                const tv = isObj(x.totals) ? values(x.totals.values) : null;
                const totals = tv || sums;
                return { type: "column", ...base, periods: x.periods as string[], series, totals: { values: totals, displays: texts(isObj(x.totals) && tv ? x.totals.displays : null, totals) } };
            }
            case "gantt": {
                if (!Array.isArray(x.tasks)) return null;
                const tasks: GanttTask[] = [];
                let dropped = isNum(x.dropped) && x.dropped > 0 ? Math.round(x.dropped) : 0;
                for (const t of x.tasks) {
                    if (!isObj(t) || !isStr(t.label)) return null;
                    const s = dayNumber(t.start), e = dayNumber(t.end);
                    if (s === null || e === null || e < s) { dropped++; continue; }   // a bad row is left out and counted
                    tasks.push({
                        label: t.label, start: t.start as string, end: t.end as string,
                        ...(optStr(t.group) ? { group: t.group as string } : {}),
                        ...(isNum(t.progress) ? { progress: clamp(t.progress, 0, 1) } : {}),
                        ...(optStr(t.status) ? { status: t.status as string } : {})
                    });
                }
                if (!tasks.length) return null;
                return { type: "gantt", ...(title ? { title } : {}), tasks, ...(dropped ? { dropped } : {}), ...(isNum(x.total) ? { total: x.total } : {}) };
            }
            case "tree": {
                if (!isObj(x.total) || !isNum(x.total.value) || !isStr(x.total.display)) return null;
                if (!Array.isArray(x.levels) || !x.levels.every(isStr)) return null;
                const root = readTree(x.root, 0, { n: MAX_TREE_NODES });
                if (!root || !root.length) return null;
                const spec: TreeSpec = {
                    type: "tree", ...base, measure: isStr(x.measure) && x.measure ? x.measure : "Total",
                    total: { value: x.total.value, display: x.total.display, ...(optStr(x.total.full) ? { full: x.total.full as string } : {}) },
                    levels: x.levels as string[], root
                };
                if (isObj(x.partial) && isNum(x.partial.shown) && isNum(x.partial.total)) spec.partial = { shown: x.partial.shown, total: x.partial.total };
                return spec;
            }
            case "waterfall": {
                if (!Array.isArray(x.items) || x.items.length < 2 || x.items.length > 60) return null;
                const items: WaterfallItem[] = [];
                for (const it of x.items) {
                    if (!isObj(it) || !isStr(it.label) || !isNum(it.value) || (it.kind !== "total" && it.kind !== "delta")) return null;
                    items.push({ label: it.label, value: it.value, display: isStr(it.display) ? it.display : short(it.value, unit), kind: it.kind, ...(it.other === true ? { other: true } : {}) });
                }
                return waterfallLevels(items) ? { type: "waterfall", ...base, items } : null;
            }
            default:
                return null;
        }
    } catch (error) {
        warn("chart spec not read", error);
        return null;
    }
}

// Where each waterfall bar starts and ends: a change floats from the level before it, a level (total)
// stands on zero. Null when a level does not equal the start plus the changes before it: such bars would
// show a total the changes don't explain, so nothing is drawn (the text answer stands).
export function waterfallLevels(items: WaterfallItem[]): Array<{ from: number; to: number }> | null {
    // rounding only, measured against the changes (the bridge's waterfallTolerance is the same rule)
    const levelsOnly = items.filter(it => it.kind === "total").map(it => Math.abs(it.value));
    const moved = items.filter(it => it.kind === "delta").reduce((t, it) => t + Math.abs(it.value), 0);
    const tol = Math.max(1e-9, Math.max(0, ...levelsOnly) * 1e-6, moved * 0.001);
    let run = 0;
    const out: Array<{ from: number; to: number }> = [];
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === "delta") { out.push({ from: run, to: run + it.value }); run += it.value; continue; }
        if (i > 0 && Math.abs(it.value - run) > tol) return null;
        out.push({ from: 0, to: it.value });
        run = it.value;
    }
    return out.some((_, i) => items[i].kind === "delta") ? out : null;
}

// A type switched off in the Format pane: what to draw instead (null = no chart, the text stays).
// The bridge already converts types the visual did not list; this is the second line of defence.
export function fallbackSpec(spec: ChartSpec | null, allow: AllowedCharts): ChartSpec | null {
    if (!spec) return null;
    switch (spec.type) {
        case "area": return allow.area ? spec : { type: "line", ...(spec.title ? { title: spec.title } : {}), ...(spec.unit ? { unit: spec.unit } : {}), series: spec.series };
        case "gauge": {
            if (allow.gauge) return spec;
            const t = spec.target;
            const tile: ChartTile = { label: spec.label || spec.title || "Value", value: spec.display };
            if (spec.full) tile.full = spec.full;
            if (t) { tile.sub = `${t.label || "Target"} ${t.display}`; if (t.value > 0) tile.meter = clamp(spec.value / t.value, 0, 1); }
            return { type: "kpi", ...(spec.title ? { title: spec.title } : {}), tiles: [tile] };
        }
        case "ribbon": return allow.ribbon ? spec : null;
        case "column": {
            if (allow.column) return spec;
            // one series (the columns of one breakdown): the same values as bars
            if (spec.series.length === 1) {
                const e = spec.series[0];
                return { type: "bar", ...(spec.title ? { title: spec.title } : {}), ...(spec.unit ? { unit: spec.unit } : {}), whole: null,
                    items: spec.periods.map((label, j) => ({ label, value: e.values[j], display: e.displays[j] })).filter(x => x.value !== null) };
            }
            const own = spec.series.filter(e => !e.other);   // (a ribbon ranks members: "Other" is not one)
            if (allow.ribbon && own.length >= 2) return { type: "ribbon", ...(spec.title ? { title: spec.title } : {}), ...(spec.unit ? { unit: spec.unit } : {}), periods: spec.periods, series: own.map(e => ({ name: e.name, values: e.values, displays: e.displays })) };
            return { type: "line", ...(spec.title ? { title: spec.title } : {}), ...(spec.unit ? { unit: spec.unit } : {}),
                series: spec.series.map((e, i) => ({ name: e.name, emphasis: !e.other && i === 0, points: spec.periods.map((label, j) => ({ label, value: e.values[j], display: e.displays[j] })) })) };
        }
        case "gantt": return allow.gantt ? spec : null;
        case "tree": return allow.tree ? spec : null;
        case "waterfall": {
            if (allow.waterfall) return spec;
            const items = spec.items.filter(it => it.kind === "delta").map(it => ({ label: it.label, value: it.value, display: it.display }));
            return items.length ? { type: "diverging", ...(spec.title ? { title: spec.title } : {}), ...(spec.unit ? { unit: spec.unit } : {}), items, total: items.length } : null;
        }
        default: return spec;
    }
}

// ------------------------------------------------------------------ number text for axes and end labels
// The value at the end of a line: 82.5M / 86.1%.
function short(v: number, unit: Unit): string {
    if (unit === "percent") return `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
    const a = Math.abs(v), sign = v < 0 ? "−" : "";
    const f = (x: number, u: string): string => `${sign}${x.toLocaleString("en-US", { maximumFractionDigits: 1 })}${u}`;
    if (a >= 1e9) return f(a / 1e9, "B");
    if (a >= 1e6) return f(a / 1e6, "M");
    if (a >= 1e4) return f(a / 1e3, "K");
    return `${sign}${a.toLocaleString("en-US", { maximumFractionDigits: a < 10 ? 2 : 0 })}`;
}
// Axis numbers: 1.2M / 350K / 86%; in lakh and crore (6 Cr / 50 L) when the answer's own figures are.
function tick(v: number, unit: Unit, indian = false): string {
    if (unit === "percent") return `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 0.1 ? 1 : 0 })}%`;
    const a = Math.abs(v), sign = v < 0 ? "−" : "";
    // enough decimals that close ticks (4.75 / 5 / 5.25 Cr) never round to the same or a wrong value
    const f = (x: number, u: string): string => `${sign}${x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : x < 100 ? 1 : 0 })}${u}`;
    if (indian) {
        if (a >= 1e7) return f(a / 1e7, " Cr");
        if (a >= 1e5) return f(a / 1e5, " L");
    }
    if (a >= 1e9) return f(a / 1e9, "B");
    if (a >= 1e6) return f(a / 1e6, "M");
    if (a >= 1e3) return f(a / 1e3, "K");
    return `${sign}${a.toLocaleString("en-US", { maximumFractionDigits: a < 10 ? 2 : 0 })}`;
}
// The bridge writes Indian-style figures as "4.20 Cr" / "12.40 L": axis ticks then follow suit.
const isIndian = (displays: string[]): boolean => displays.some(d => /\d\s?(Cr|L)\b/.test(d));
function niceTicks(lo: number, hi: number, count = 4): number[] {
    if (lo === hi) { hi = lo === 0 ? 1 : lo + Math.abs(lo) * 0.1; }
    const raw = (hi - lo) / count;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw) || raw;
    const out: number[] = [];
    for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9 && out.length < 40; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
    return out;
}
// A round number at or above x (for a gauge's end): 49.5M -> 50M, 0.93 -> 1.
function niceCeil(x: number): number {
    if (x <= 0) return 1;
    const pow = Math.pow(10, Math.floor(Math.log10(x)));
    const m = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(s => s * pow >= x * (1 - 1e-9)) || 10;
    return m * pow;
}
const pct = (f: number): string => `${(f * 100).toLocaleString("en-US", { maximumFractionDigits: Math.abs(f) < 0.1 ? 1 : 0 })}%`;
// white or ink text on a colored fill
function inkOn(fill: string): string {
    const m = /^#?([\da-f]{6})$/i.exec(fill.trim());
    if (!m) return "#ffffff";
    const n = parseInt(m[1], 16), ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
    const lum = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    return lum > 0.2 ? "#1b1740" : "#ffffff";   // (whichever is read better: they are equal at 0.2)
}

// ------------------------------------------------------------------ drawing to the card's width
// A chart that depends on its width redraws when its holder's width changes: a ResizeObserver where
// there is one, and the visual's update (viewport changes) through refreshCharts(). Draws run in the
// next animation frame (never inside the observer callback, so no resize loop) and only when the width
// actually changed; the height that a draw produces never triggers another draw.
// seen: the holder has been in the page. A chart is built before it is added, so "not in the page" means
// "not yet" until it has been seen; after that it means "gone" (New chat, an answer removed), and the entry
// and its observer are dropped even if it was never drawn (a chart kept hidden behind the List view, or one
// whose draw failed), so they can't pile up.
interface Sized { holder: HTMLElement; schedule: () => void; drawn: boolean; seen: boolean; drop: () => void }
const sizedCharts = new Set<Sized>();
function onWidth(holder: HTMLElement, draw: (width: number) => void): void {
    let last = 0, frame = 0;
    let observer: ResizeObserver | null = null;
    const entry: Sized = { holder, schedule: () => undefined, drawn: false, seen: false, drop: () => { sizedCharts.delete(entry); observer?.disconnect(); } };
    const run = (): void => {
        frame = 0;
        if (!holder.isConnected) { if (entry.seen || entry.drawn) entry.drop(); return; }
        entry.seen = true;
        const w = Math.floor(holder.clientWidth);
        if (!w || w === last) return;
        last = w;
        try { draw(w); entry.drawn = true; } catch (error) { warn("chart not drawn", error); holder.replaceChildren(); }
    };
    entry.schedule = (): void => {
        if (frame) return;
        frame = typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame(run) : window.setTimeout(run, 16);
    };
    if (typeof ResizeObserver !== "undefined") { observer = new ResizeObserver(() => entry.schedule()); observer.observe(holder); }
    sizedCharts.add(entry);
    entry.schedule();
}
// Called from the visual's update(): redraw charts whose width changed (also where ResizeObserver is missing).
export function refreshCharts(): void {
    for (const c of Array.from(sizedCharts)) {
        if (c.holder.isConnected) c.seen = true;
        else if (c.seen || c.drawn) { c.drop(); continue; }
        c.schedule();
    }
}

// One tooltip for the whole visual, placed next to the pointer and kept inside the visual.
export class Tooltip {
    private node: HTMLDivElement;
    constructor(private host: HTMLElement) {
        this.node = div("am-tip");
        this.node.setAttribute("role", "tooltip");
        this.node.hidden = true;
        host.appendChild(this.node);
    }
    show(ev: MouseEvent, title: string, lines: Array<[string, string, string?]>): void {
        const n = this.node;
        n.replaceChildren(div("am-tip-title", title));
        for (const [name, value, swatch] of lines) {
            const row = div("am-tip-row");
            if (swatch) { const s = div("am-tip-swatch"); s.style.background = swatch; row.appendChild(s); }
            if (name) row.appendChild(div("am-tip-name", name));
            row.appendChild(div("am-tip-value", value));
            n.appendChild(row);
        }
        n.hidden = false;
        const box = this.host.getBoundingClientRect();
        const w = n.offsetWidth, h = n.offsetHeight;
        let x = ev.clientX - box.left + 12, y = ev.clientY - box.top + 12;
        if (x + w > box.width - 4) x = Math.max(4, ev.clientX - box.left - w - 12);
        if (y + h > box.height - 4) y = Math.max(4, ev.clientY - box.top - h - 12);
        n.style.left = `${x}px`; n.style.top = `${y}px`;
    }
    hide(): void { this.node.hidden = true; this.node.replaceChildren(); }
}

// One color per member of a chart, kept apart: each member gets the report theme's color for it (the same
// member keeps its color from one answer to the next), and a member whose color another member of the same
// chart already has gets the next unused one of a fixed set. Colors follow the member's name, never its
// position or rank, so sorting, filtering or a missing period never moves them.
const DISTINCT = ["#118DFF", "#E66C37", "#6B007B", "#E044A7", "#12239E", "#D9B300", "#1AAB40", "#744EC2", "#D64550", "#197278", "#B887AD", "#5D6B7D"];
export function memberColors(names: string[], o: Pick<ChartOptions, "sliceColor" | "highContrast">): Map<string, string> {
    const out = new Map<string, string>();
    const unique = Array.from(new Set(names));
    if (o.highContrast) { unique.forEach(n => out.set(n, o.sliceColor(n))); return out; }
    // Independent of the order the members come in: a member whose theme color no other member of the chart has
    // keeps it; where several share one, the first by name keeps it and the others get unused colors, by name.
    const theme = new Map(unique.map(n => [n, o.sliceColor(n)]));
    const byColor = new Map<string, string[]>();
    unique.forEach(n => { const c = (theme.get(n) as string).toLowerCase(); byColor.set(c, [...(byColor.get(c) || []), n]); });
    const used = new Set(byColor.keys());
    const later: string[] = [];
    byColor.forEach(list => { const sorted = [...list].sort(); out.set(sorted[0], theme.get(sorted[0]) as string); later.push(...sorted.slice(1)); });
    for (const n of later.sort()) {
        const c = DISTINCT.find(d => !used.has(d.toLowerCase())) || (theme.get(n) as string);
        out.set(n, c);
        used.add(c.toLowerCase());
    }
    return out;
}

// A legend of colored keys (2 or more series); the text stays in text colors.
function legend(entries: Array<{ label: string; color: string; line?: boolean; muted?: boolean }>, extraClass = ""): HTMLElement {
    const box = div(`am-legend am-legend-inline${extraClass ? ` ${extraClass}` : ""}`);
    for (const e of entries) {
        const row = div("am-legend-row");
        const sw = div(`am-legend-swatch${e.line ? " am-legend-line" : ""}${e.muted ? " am-context" : ""}`);
        sw.style.background = e.color;
        row.append(sw, div("am-legend-label", e.label));
        row.title = e.label;
        box.appendChild(row);
    }
    return box;
}

// ------------------------------------------------------------------ KPI tiles
function kpi(spec: KpiSpec, o: ChartOptions): HTMLElement {
    const grid = div("am-kpis");
    grid.style.setProperty("--am-kpi-n", String(spec.tiles.length));
    for (const t of spec.tiles) {
        // a figure whose rise is bad (returns, wastage...) has the increase / decrease colors swapped
        const tile = div(`am-kpi${t.better ? ` rp-${t.better}-better` : ""}`);
        tile.appendChild(div("am-kpi-label", t.label));
        const exact = t.full && t.full !== t.value ? t.full : "";
        const value = div("am-kpi-value", o.kpiValue === "full" && exact ? exact : t.value);
        if (exact && o.kpiValue === "short") value.title = exact;
        if (o.kpiValue === "full" && exact) value.classList.add("am-kpi-value-exact");
        tile.appendChild(value);
        if (exact && o.kpiValue === "both") tile.appendChild(div("am-kpi-full", exact));
        if (t.delta) {
            const d = div(`am-kpi-delta rp-${t.delta.dir}`);
            d.append(div("am-kpi-arrow", t.delta.dir === "up" ? "▲" : t.delta.dir === "down" ? "▼" : "■"), div("", t.delta.text));
            tile.appendChild(d);
        }
        if (typeof t.meter === "number" && Number.isFinite(t.meter)) {
            const track = div("am-meter");
            const fill = div("am-meter-fill");
            fill.style.width = `${clamp(t.meter, 0, 1) * 100}%`;
            fill.style.background = o.main;
            track.appendChild(fill);
            track.setAttribute("role", "img");
            track.setAttribute("aria-label", `${Math.round(t.meter * 100)}%`);
            tile.appendChild(track);
        }
        if (t.sub) tile.appendChild(div("am-kpi-sub", t.sub));
        grid.appendChild(tile);
    }
    return grid;
}

// The label column is as wide as the longest label (up to a third of the card) and the value column as
// wide as the longest value, so every bar track starts and ends at the same place with no dead gap.
function barColumns(list: HTMLElement, items: ChartPoint[]): void {
    const longest = Math.max(...items.map(x => x.display.length), 1);
    list.style.setProperty("--am-value-w", `${Math.min(24, longest) * 0.62 + 0.4}em`);
    const label = Math.max(...items.map(x => x.label.length), 4);
    list.style.setProperty("--am-label-w", `${Math.min(40, label) * 0.56 + 0.8}em`);
}
const tipLines = (it: ChartPoint): Array<[string, string]> => [["", it.full && it.full !== it.display ? it.full : it.display]];

// A bar that opens: click or Enter / Space, with a label saying so (bridge drill.js offers what is inside).
function pickable(row: HTMLElement, label: string, figure: string, o: ChartOptions): void {
    if (!o.onPick || !o.pickable || !o.pickable(label)) return;
    const pick = o.onPick;
    row.classList.add("am-pickable");
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", `${label}, ${figure}: drill down`);
    row.addEventListener("click", () => { o.tooltip.hide(); pick(label, row); });
    row.addEventListener("keydown", (ev: KeyboardEvent) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(label, row); } });
}

// ------------------------------------------------------------------ horizontal bars
function bars(items: ChartPoint[], o: ChartOptions, all: ChartPoint[] = items): HTMLElement {
    const list = div("am-bars");
    barColumns(list, all);
    const vals = all.map(x => x.value ?? 0);
    const max = Math.max(...vals, 0), min = Math.min(...vals, 0);
    const span = max - min || 1;
    const zero = (-min / span) * 100;
    for (const it of items) {
        const v = it.value ?? 0;
        const row = div("am-bar-row");
        row.appendChild(div("am-bar-label", it.label)).title = it.label;
        const track = div("am-bar-track");
        const fill = div(`am-bar-fill${v < 0 ? " am-neg" : ""}`);
        const w = (Math.abs(v) / span) * 100;
        fill.style.width = `${Math.max(w, v !== 0 ? 0.6 : 0)}%`;
        fill.style.left = `${v < 0 ? zero - w : zero}%`;
        fill.style.background = o.main;
        track.appendChild(fill);
        row.appendChild(track);
        if (o.showValues) row.appendChild(div("am-bar-value", it.display));
        row.addEventListener("mousemove", ev => o.tooltip.show(ev, it.label, tipLines(it)));
        row.addEventListener("mouseleave", () => o.tooltip.hide());
        pickable(row, it.label, it.display, o);
        list.appendChild(row);
    }
    if (!o.showValues) list.classList.add("am-bars-novalues");
    return list;
}

// ------------------------------------------------------------------ bars up / down from zero
// Colored by direction. Centered on zero only when some went up and some down; when all moved the same
// way the bars start at the left edge, so no half of the chart sits empty.
function diverging(items: ChartPoint[], o: ChartOptions, all: ChartPoint[] = items): HTMLElement {
    const list = div("am-bars am-diverging");
    barColumns(list, all);
    const vals = all.map(x => x.value ?? 0);
    const mixed = vals.some(v => v < 0) && vals.some(v => v > 0);
    const max = Math.max(...vals.map(Math.abs), 0) || 1;
    for (const it of items) {
        const v = it.value ?? 0;
        const row = div("am-bar-row");
        row.appendChild(div("am-bar-label", it.label)).title = it.label;
        const track = div(`am-bar-track${mixed ? " am-split" : ""}`);
        const fill = div(`am-bar-fill ${v < 0 ? "am-down-fill" : "am-up-fill"}${mixed && v < 0 ? " am-neg" : ""}`);
        const w = (Math.abs(v) / max) * (mixed ? 50 : 100);
        fill.style.width = `${Math.max(w, v !== 0 ? 0.6 : 0)}%`;
        fill.style.left = mixed ? (v < 0 ? `${50 - w}%` : "50%") : "0%";
        track.appendChild(fill);
        row.appendChild(track);
        if (o.showValues) row.appendChild(div(`am-bar-value ${v < 0 ? "am-down" : v > 0 ? "am-up" : ""}`, it.display));
        row.addEventListener("mousemove", ev => o.tooltip.show(ev, it.label, tipLines(it)));
        row.addEventListener("mouseleave", () => o.tooltip.hide());
        pickable(row, it.label, it.display, o);
        list.appendChild(row);
    }
    if (!o.showValues) list.classList.add("am-bars-novalues");
    return list;
}

// ------------------------------------------------------------------ donut (a share of one whole)
interface Slice { label: string; share: number; display: string; color: string }
function pieSlices(spec: BarSpec, o: ChartOptions): Slice[] | null {
    const items = spec.items.filter(x => x.value !== null);
    if (!spec.whole || spec.type !== "bar" || !items.length || o.pieMode === "never" || !o.allow.donut) return null;
    const asked = spec.prefer === "pie";
    if (o.pieMode === "shares" && !asked) return null;
    if (o.pieMode === "small" && !asked && items.length > 6) return null;
    const total = items.reduce((t, x) => t + (x.value || 0), 0);
    const shareOf = (x: ChartPoint): number => (typeof x.share === "number" ? x.share : total ? (x.value || 0) / total : 0);
    if (items.some(x => shareOf(x) < 0 || (x.value ?? 0) < 0)) return null;   // not parts of one positive whole: bars
    const positive = items.filter(x => shareOf(x) > 0);                          // a zero slice is not drawn
    const keep = positive.length > 6 ? positive.slice(0, 5) : positive;
    const colors = memberColors(keep.map(x => x.label), o);
    const slices: Slice[] = keep.map(x => ({ label: x.label, share: shareOf(x), display: x.full || x.display, color: colors.get(x.label) as string }));
    const folded = positive.slice(keep.length).reduce((t, x) => t + shareOf(x), 0) + Math.max(0, spec.whole.rest || 0);
    if (folded > 0.0005) slices.push({ label: spec.whole.restLabel || "All others", share: folded, display: "", color: o.context });
    return slices.length >= 2 ? slices : null;
}
function donut(slices: Slice[], o: ChartOptions): HTMLElement {
    const box = div(`am-pie${o.donut.legendBottom ? " am-pie-bottom" : ""}`);
    const holder = div("am-pie-holder");
    const sum = slices.reduce((t, s) => t + s.share, 0) || 1;
    const lg = div("am-legend am-pie-legend");
    for (const s of slices) {
        const row = div("am-legend-row");
        const sw = div("am-legend-swatch");
        sw.style.background = s.color;
        const shown = o.donut.legendValues === "value" ? (s.display || pct(s.share))
            : o.donut.legendValues === "both" && s.display ? `${s.display} (${pct(s.share)})` : pct(s.share);
        row.append(sw, div("am-legend-label", s.label), div("am-legend-share", shown));
        row.title = s.display ? `${s.label}: ${s.display}` : s.label;
        lg.appendChild(row);
    }
    box.append(holder, lg);
    holder.style.minHeight = "120px";
    onWidth(box, width => {
        // narrow cards put the legend under the donut whatever the setting
        const bottom = o.donut.legendBottom || width < 340;
        box.classList.toggle("am-pie-bottom", bottom);
        const size = Math.round(bottom ? clamp(width * 0.5, 130, 200) : clamp(width * 0.3, 120, 180));
        const c = size / 2, r = c - 2, inner = r * clamp(o.donut.inner, 0, 0.85);
        const g = svg("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: "am-pie-svg", role: "img" });
        g.setAttribute("aria-label", slices.map(s => `${s.label} ${pct(s.share)}`).join(", "));
        let a0 = -Math.PI / 2;
        const p = (a: number, rad: number): string => `${(c + rad * Math.cos(a)).toFixed(2)} ${(c + rad * Math.sin(a)).toFixed(2)}`;
        for (const s of slices) {
            const a1 = a0 + (s.share / sum) * Math.PI * 2;
            const large = a1 - a0 > Math.PI ? 1 : 0;
            const full = slices.length === 1 || a1 - a0 >= Math.PI * 2 - 1e-6;
            const d = full
                ? `M ${p(0, r)} A ${r} ${r} 0 1 1 ${p(Math.PI, r)} A ${r} ${r} 0 1 1 ${p(0, r)} ${inner > 0 ? `M ${p(0, inner)} A ${inner} ${inner} 0 1 0 ${p(Math.PI, inner)} A ${inner} ${inner} 0 1 0 ${p(0, inner)} ` : ""}Z`
                : inner > 0
                    ? `M ${p(a0, r)} A ${r} ${r} 0 ${large} 1 ${p(a1, r)} L ${p(a1, inner)} A ${inner} ${inner} 0 ${large} 0 ${p(a0, inner)} Z`
                    : `M ${c} ${c} L ${p(a0, r)} A ${r} ${r} 0 ${large} 1 ${p(a1, r)} Z`;
            const path = svg("path", { d, fill: s.color, stroke: o.surface, "stroke-width": 2, "stroke-linejoin": "round", "fill-rule": "evenodd" });
            path.addEventListener("mousemove", ev => o.tooltip.show(ev, s.label, [[pct(s.share), s.display, s.color]]));
            path.addEventListener("mouseleave", () => o.tooltip.hide());
            g.appendChild(path);
            // percent on the slice when it has room for it
            if (o.donut.labels && (a1 - a0) >= 0.42) {
                const mid = (a0 + a1) / 2, rr = inner > 0 ? (r + inner) / 2 : r * 0.62;
                const label = pct(s.share);
                if ((r - inner) >= 18 || inner === 0) {
                    const t = svgText(label, { x: (c + rr * Math.cos(mid)).toFixed(1), y: (c + rr * Math.sin(mid) + 3.5).toFixed(1), "text-anchor": "middle", class: "am-slice-label", fill: inkOn(s.color) });
                    t.setAttribute("pointer-events", "none");
                    g.appendChild(t);
                }
            }
            a0 = a1;
        }
        holder.style.minHeight = "";
        holder.replaceChildren(g);
    });
    return box;
}

// ------------------------------------------------------------------ line / area over time (redrawn to its width)
function trend(spec: TrendSpec, o: ChartOptions): HTMLElement {
    const box = div(`am-line-chart${spec.type === "area" ? " am-area-chart" : ""}`);
    const series = spec.series.filter(s => s.points.length);
    const labels = series.reduce((a, s) => (s.points.length > a.length ? s.points.map(p => p.label) : a), [] as string[]);
    const n = labels.length;
    const val = (s: ChartSeries, i: number): number | null => { const v = s.points[i]?.value; return v === null || v === undefined || !Number.isFinite(v) ? null : v; };
    const all = series.flatMap(s => s.points.map(p => p.value)).filter((v): v is number => v !== null && Number.isFinite(v));
    if (!series.length || !all.length) return box;
    const isArea = spec.type === "area";
    const stacked = isArea && !!spec.stacked && series.length > 1 && all.every(v => v >= 0);
    // Stacked areas and three or more lines (one per member or year): a color per series, so each can be
    // told apart. One line, or a line beside its reference (a measure and its average, this year and last):
    // the emphasised one in the main color, the other quieter.
    const perSeries = stacked || series.length >= 3;
    const seriesColors = perSeries ? memberColors(series.map(s => s.name), o) : null;
    const colorOf = (s: ChartSeries): string => (seriesColors ? seriesColors.get(s.name) as string : series.length === 1 || s.emphasis ? o.main : o.context);
    // stacked: each series sits on the ones before it (a missing value adds nothing)
    const cum: number[][] = [];
    if (stacked) series.forEach((s, j) => { cum.push(labels.map((_, i) => (j ? cum[j - 1][i] : 0) + (val(s, i) ?? 0))); });
    const dataMin = Math.min(...all), dataMax = stacked ? Math.max(...cum[cum.length - 1]) : Math.max(...all);
    // Lines (not areas or bars) zoom in on a narrow, all-positive range so the trend is visible; the
    // axis then starts at the lowest tick, marked with a small break at the bottom of the axis.
    let ticks: number[], broken = false;
    if (!isArea && dataMin > 0 && dataMax - dataMin < dataMax * 0.5) {
        const pad = (dataMax - dataMin) * 0.25 || dataMax * 0.05;
        ticks = niceTicks(Math.max(0, dataMin - pad), dataMax + pad);
        broken = ticks[0] > 0;
    } else ticks = niceTicks(Math.min(0, dataMin), Math.max(0, dataMax));
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const indian = isIndian(series.flatMap(s => s.points.map(p => p.display)));
    if (series.length > 1) box.appendChild(legend(series.map(s => ({ label: s.name, color: colorOf(s), line: !stacked, muted: !perSeries && !s.emphasis }))));
    const holder = div("am-line-holder");
    holder.style.minHeight = `${o.lineHeight}px`;
    box.appendChild(holder);
    const fillOpacity = stacked ? clamp(o.trend.areaOpacity * 3, 0.35, 0.9) : o.trend.areaOpacity;
    onWidth(holder, width => {
        if (width < 60) return;
        const h = o.lineHeight, left = Math.max(...ticks.map(t => tick(t, spec.unit, indian).length)) * 6.2 + 10, right = 14, top = 12, bottom = 22;
        const pw = Math.max(10, width - left - right), ph = Math.max(10, h - top - bottom);
        const x = (i: number): number => left + (n === 1 ? pw / 2 : (i / (n - 1)) * pw);
        const y = (v: number): number => top + ph - ((clamp(v, lo, hi) - lo) / (hi - lo || 1)) * ph;
        const root = svg("svg", { width, height: h, viewBox: `0 0 ${width} ${h}`, class: "am-line-svg", role: "img" });
        root.setAttribute("aria-label", `${spec.title || "Trend"}: ${labels[0]} to ${labels[n - 1]}${broken ? `; the value axis starts at ${tick(lo, spec.unit, indian)}` : ""}`);
        for (const t of ticks) {
            root.appendChild(svg("line", { x1: left, x2: left + pw, y1: y(t), y2: y(t), class: t === 0 ? "am-axis-zero" : "am-grid" }));
            root.appendChild(svgText(tick(t, spec.unit, indian), { x: left - 6, y: y(t) + 3.5, "text-anchor": "end", class: "am-tick" }));
        }
        if (broken) {
            // a small zigzag on the axis: it does not start at zero
            const yb = top + ph;
            const brk = svg("path", { d: `M${left - 2} ${yb + 0.5} l3 -4 l3 7 l3 -7 l3 4`, class: "am-axis-break" });
            const title = svg("title");
            title.textContent = `The axis starts at ${tick(lo, spec.unit, indian)}, not 0`;
            brk.appendChild(title);
            root.appendChild(brk);
        }
        // x labels: first, last and evenly spaced ones in between, none touching another
        const anchorOf = (i: number): string => (n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle");
        const extent = (i: number): [number, number] => { const w = textWidth(labels[i]), a = anchorOf(i); return a === "start" ? [x(i), x(i) + w] : a === "end" ? [x(i) - w, x(i)] : [x(i) - w / 2, x(i) + w / 2]; };
        const widest = Math.max(...labels.map(l => textWidth(l))) + 12;
        const stepI = Math.max(1, Math.ceil(widest / (n > 1 ? pw / (n - 1) : pw)));
        const shown: number[] = [0];
        const lastBox = extent(n - 1);
        for (let i = stepI; i < n - 1; i += stepI) {
            const e = extent(i), prev = extent(shown[shown.length - 1]);
            if (e[0] > prev[1] + 8 && e[1] < lastBox[0] - 8) shown.push(i);
        }
        if (n > 1 && lastBox[0] > extent(shown[shown.length - 1])[1] + 4) shown.push(n - 1);
        else if (n > 1) shown[shown.length - 1] = n - 1;   // the latest period wins over its neighbour
        for (const i of shown) root.appendChild(svgText(labels[i], { x: x(i), y: h - 6, "text-anchor": anchorOf(i), class: "am-tick" }));
        const base = y(Math.max(lo, Math.min(0, hi)));
        if (stacked) {
            series.forEach((s, j) => {
                const top_ = cum[j], under = j ? cum[j - 1] : labels.map(() => 0);
                let d = labels.map((_, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(top_[i]).toFixed(1)}`).join(" ");
                for (let i = n - 1; i >= 0; i--) d += ` L${x(i).toFixed(1)} ${y(under[i]).toFixed(1)}`;
                root.appendChild(svg("path", { d: `${d} Z`, fill: colorOf(s), "fill-opacity": fillOpacity, stroke: "none", "data-series": s.name }));
            });
            // a surface-colored gap along each band's top edge keeps neighbouring bands apart
            series.forEach((_, j) => {
                if (j === series.length - 1) return;
                const d = labels.map((_, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(cum[j][i]).toFixed(1)}`).join(" ");
                root.appendChild(svg("path", { d, fill: "none", stroke: o.surface, "stroke-width": 1.5, "stroke-linejoin": "round" }));
            });
            const topD = labels.map((_, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(cum[cum.length - 1][i]).toFixed(1)}`).join(" ");
            root.appendChild(svg("path", { d: topD, fill: "none", stroke: colorOf(series[series.length - 1]), "stroke-width": 1.5, "stroke-linejoin": "round", "stroke-opacity": 0.9 }));
        }
        const ordered = stacked ? [] : [...series].sort((a, b) => Number(a.emphasis) - Number(b.emphasis)); // emphasized line on top
        for (const s of ordered) {
            const stroke = colorOf(s), sw = s.emphasis || series.length === 1 ? 2 : 1.5;
            if (isArea) {
                // the filled area under each unbroken run of values
                let run: number[] = [];
                const flush = (): void => {
                    if (run.length) {
                        const top_ = run.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(val(s, i) as number).toFixed(1)}`).join(" ");
                        const d = `${top_} L${x(run[run.length - 1]).toFixed(1)} ${base.toFixed(1)} L${x(run[0]).toFixed(1)} ${base.toFixed(1)} Z`;
                        root.appendChild(svg("path", { d, fill: stroke, "fill-opacity": fillOpacity, stroke: "none", "data-series": s.name }));
                    }
                    run = [];
                };
                labels.forEach((_, i) => { if (val(s, i) === null) flush(); else run.push(i); });
                flush();
            }
            let d = "", dashed = "", pen = false, prev = -1;
            s.points.forEach((p, i) => {
                if (p.value === null || !Number.isFinite(p.value)) { pen = false; return; }
                // a segment into an incomplete period (the month still running) is drawn dashed
                if (p.partial && pen && prev >= 0) dashed += `M${x(prev).toFixed(1)} ${y(s.points[prev].value as number).toFixed(1)} L${x(i).toFixed(1)} ${y(p.value).toFixed(1)} `;
                else d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)} `;
                pen = !p.partial;
                prev = i;
            });
            if (d) root.appendChild(svg("path", { d, fill: "none", stroke, "stroke-width": sw, "stroke-linejoin": "round", "stroke-linecap": "round", class: "am-trend-line" }));
            if (dashed) root.appendChild(svg("path", { d: dashed, fill: "none", stroke, "stroke-width": sw, "stroke-dasharray": "4 4", "stroke-linecap": "round" }));
            if (o.trend.points && n <= 60) {
                s.points.forEach((p, i) => { if (val(s, i) !== null) root.appendChild(svg("circle", { cx: x(i), cy: y(p.value as number), r: 3, fill: stroke, stroke: o.surface, "stroke-width": 1.5, class: "am-trend-point" })); });
            }
            if (s.emphasis || series.length === 1) {
                let lastI = -1;
                s.points.forEach((_, i) => { if (val(s, i) !== null) lastI = i; });
                if (lastI >= 0) {
                    const v = s.points[lastI].value as number;
                    root.appendChild(svg("circle", { cx: x(lastI), cy: y(v), r: 4, fill: stroke, stroke: o.surface, "stroke-width": 2 }));
                    const lx = x(lastI), label = s.points[lastI].display;
                    const anchor = lx + textWidth(label, 11) / 2 > left + pw + right ? "end" : lx - textWidth(label, 11) / 2 < left ? "start" : "middle";
                    root.appendChild(svgText(label, { x: anchor === "end" ? Math.min(lx, left + pw + 4) : lx, y: Math.max(10, y(v) - 9), "text-anchor": anchor, class: "am-point-label" }));
                }
            }
        }
        // hover: a guide line, dots and every series' value for the nearest period
        const guide = svg("line", { y1: top, y2: top + ph, class: "am-guide", visibility: "hidden" });
        const dots = series.map(s => svg("circle", { r: 4, fill: colorOf(s), stroke: o.surface, "stroke-width": 2, visibility: "hidden" }));
        root.append(guide, ...dots);
        const hit = svg("rect", { x: left, y: top, width: pw, height: ph, fill: "transparent" });
        hit.addEventListener("mousemove", ev => {
            const bx = root.getBoundingClientRect();
            const i = n === 1 ? 0 : Math.round(((ev.clientX - bx.left - left) / pw) * (n - 1));
            const k = clamp(i, 0, n - 1);
            guide.setAttribute("x1", String(x(k))); guide.setAttribute("x2", String(x(k))); guide.setAttribute("visibility", "visible");
            series.forEach((s, j) => {
                const v = val(s, k);
                if (v === null) { dots[j].setAttribute("visibility", "hidden"); return; }
                dots[j].setAttribute("cx", String(x(k))); dots[j].setAttribute("cy", String(y(stacked ? cum[j][k] : v))); dots[j].setAttribute("visibility", "visible");
            });
            const rows: Array<[string, string, string?]> = series.map(s => [series.length > 1 ? s.name : "", s.points[k]?.display ?? "–", series.length > 1 ? colorOf(s) : undefined]);
            o.tooltip.show(ev, labels[k], stacked ? rows.reverse() : rows);
        });
        hit.addEventListener("mouseleave", () => { guide.setAttribute("visibility", "hidden"); dots.forEach(d => d.setAttribute("visibility", "hidden")); o.tooltip.hide(); });
        root.appendChild(hit);
        holder.style.minHeight = "";
        holder.replaceChildren(root);
    });
    return box;
}

// ------------------------------------------------------------------ gauge: actual against a target
// A half ring from min to max; the fill stops at the value (clamped to the ring, the text keeps the real
// value); a marker at the target when there is one. Never invents a target.
function gauge(spec: GaugeSpec, o: ChartOptions): HTMLElement {
    const box = div("am-gauge");
    const holder = div("am-gauge-holder");
    const min = spec.min ?? 0;
    const t = spec.target;
    let max = spec.max;
    if (max === undefined) {
        if (spec.unit === "percent" && min === 0 && spec.value <= 1 && (!t || t.value <= 1)) max = 1;
        else {
            const top = Math.max(spec.value, t ? t.value : -Infinity);
            max = top > min ? niceCeil((top - min) * 1.1) + min : min + (Math.abs(min) || 1);
        }
    }
    if (!(max > min)) max = min + 1;
    const frac = (v: number): number => clamp((v - min) / (max - min), 0, 1);
    const f = frac(spec.value);
    const indian = isIndian([spec.display, t ? t.display : ""]);
    const ratio = t && t.value > 0 ? spec.value / t.value : null;
    const tip = (ev: MouseEvent): void => o.tooltip.show(ev, spec.label || spec.title || "Value", [
        ["", spec.full || spec.display, o.gauge.color],
        ...(t ? [[t.label || "Target", t.full || t.display, o.gauge.target] as [string, string, string]] : []),
        ...(ratio !== null ? [["Of target", pct(ratio)] as [string, string]] : [])
    ]);
    box.appendChild(holder);
    // what the ring shows, in words (also the key for the colors)
    const key = div("am-gauge-key");
    const item = (cls: string, color: string, name: string, value: string): void => {
        const row = div("am-gauge-key-item");
        const sw = div(`am-gauge-swatch ${cls}`);
        sw.style.background = color;
        row.append(sw, div("am-gauge-key-name", name), div("am-gauge-key-value", value));
        key.appendChild(row);
    };
    item("", o.gauge.color, spec.label || "Value", spec.display);
    if (t) item("am-gauge-swatch-target", o.gauge.target, t.label || "Target", t.display);
    if (ratio !== null) key.appendChild(div("am-gauge-key-ratio", `${pct(ratio)} of target`));
    box.appendChild(key);
    holder.style.minHeight = "150px";
    onWidth(holder, width => {
        const avail = Math.min(width, 340);
        const topPad = t ? 18 : 6, side = 6;
        const rOut = Math.max(40, (avail - side * 2) / 2), thick = clamp(rOut * 0.2, 12, 30), rIn = rOut - thick, rm = rOut - thick / 2;
        const h = Math.round(topPad + rOut + 20);
        const cx = width / 2, cy = topPad + rOut;
        const pt = (a: number, r: number): [number, number] => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
        const arc = (a0: number, a1: number): string => { const [x0, y0] = pt(a0, rm), [x1, y1] = pt(a1, rm); return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${rm} ${rm} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
        const root = svg("svg", { width, height: h, viewBox: `0 0 ${width} ${h}`, class: "am-gauge-svg", role: "img" });
        root.setAttribute("aria-label", `${spec.label || spec.title || "Value"} ${spec.display}${t ? `, ${t.label || "target"} ${t.display}` : ""}, scale ${tick(min, spec.unit, indian)} to ${tick(max, spec.unit, indian)}`);
        root.appendChild(svg("path", { d: arc(Math.PI, 0), fill: "none", class: "am-gauge-track", "stroke-width": thick }));
        if (f > 0) root.appendChild(svg("path", { d: arc(Math.PI, Math.PI - f * Math.PI), fill: "none", stroke: o.gauge.color, "stroke-width": thick, class: "am-gauge-value" }));
        if (t) {
            const a = Math.PI - frac(t.value) * Math.PI;
            const [x0, y0] = pt(a, rIn - 3), [x1, y1] = pt(a, rOut + 4);
            root.appendChild(svg("line", { x1: x0, y1: y0, x2: x1, y2: y1, stroke: o.surface, "stroke-width": 6, "stroke-linecap": "round" }));
            root.appendChild(svg("line", { x1: x0, y1: y0, x2: x1, y2: y1, stroke: o.gauge.target, "stroke-width": 2.5, "stroke-linecap": "round", class: "am-gauge-target" }));
            // the target's value next to the marker, when it fits inside the chart
            const [lx, ly] = pt(a, rOut + 8), c = Math.cos(a), w = textWidth(t.display, 10.5);
            const anchor = c > 0.3 ? "start" : c < -0.3 ? "end" : "middle";
            const left = anchor === "start" ? lx : anchor === "end" ? lx - w : lx - w / 2;
            if (left >= 2 && left + w <= width - 2 && ly >= 9) root.appendChild(svgText(t.display, { x: lx.toFixed(1), y: (ly + (Math.sin(a) > 0.5 ? 0 : 4)).toFixed(1), "text-anchor": anchor, class: "am-gauge-target-label" }));
        }
        // start and end values (the end one gives way to a target label drawn right next to it)
        const targetAt = t ? frac(t.value) : -1;
        if (o.gauge.minMax) {
            if (targetAt > 0.04 || !root.querySelector(".am-gauge-target-label")) root.appendChild(svgText(tick(min, spec.unit, indian), { x: (cx - rm).toFixed(1), y: cy + 14, "text-anchor": "middle", class: "am-tick am-gauge-min" }));
            if (targetAt < 0.96 || !root.querySelector(".am-gauge-target-label")) root.appendChild(svgText(tick(max, spec.unit, indian), { x: (cx + rm).toFixed(1), y: cy + 14, "text-anchor": "middle", class: "am-tick am-gauge-max" }));
        }
        const size = clamp(rIn * 0.36, 16, 32);
        const vt = svgText(spec.display, { x: cx, y: cy - 4, "text-anchor": "middle", class: "am-gauge-text" });
        vt.style.fontSize = `${size.toFixed(1)}px`;
        root.appendChild(vt);
        if (spec.label && rIn > 46) {
            const lt = svgText(spec.label, { x: cx, y: cy - 6 - size, "text-anchor": "middle", class: "am-gauge-label" });
            root.insertBefore(lt, vt);
            if (textWidth(spec.label, 11) > rIn * 1.7) lt.remove();
        }
        const hit = svg("rect", { x: cx - rOut, y: topPad - 4, width: rOut * 2, height: rOut + 8, fill: "transparent" });
        hit.addEventListener("mousemove", tip);
        hit.addEventListener("mouseleave", () => o.tooltip.hide());
        root.appendChild(hit);
        holder.style.minHeight = "";
        holder.replaceChildren(root);
    });
    return box;
}

// ------------------------------------------------------------------ ribbon: ranking across periods
// Per period, members are stacked by rank (rank 1, the highest value, on top), each segment as tall as
// its value; bands join each member's segments from one period to the next, so a rank change shows as a
// crossing. A missing value leaves a gap (no segment, no band in or out).
export function ribbonRanks(series: RibbonSeries[], periods: number): Array<Array<number | null>> {
    const ranks = series.map(() => new Array<number | null>(periods).fill(null));
    for (let p = 0; p < periods; p++) {
        const present = series.map((s, j) => ({ j, v: s.values[p] })).filter((e): e is { j: number; v: number } => e.v !== null && Number.isFinite(e.v));
        present.sort((a, b) => b.v - a.v || a.j - b.j);
        present.forEach((e, k) => { ranks[e.j][p] = k > 0 && present[k - 1].v === e.v ? ranks[present[k - 1].j][p] : k + 1; });
    }
    return ranks;
}
function ribbon(spec: RibbonSpec, o: ChartOptions): HTMLElement {
    const box = div("am-ribbon");
    const P = spec.periods.length;
    // the biggest members over all periods, up to the set maximum
    const sumOf = (s: RibbonSeries): number => s.values.reduce((t: number, v) => t + (v !== null && v > 0 ? v : 0), 0);
    const order = spec.series.map((s, j) => ({ s, j, t: sumOf(s) })).sort((a, b) => b.t - a.t || a.j - b.j);
    const kept = order.slice(0, Math.max(2, o.ribbonMax)).sort((a, b) => a.j - b.j).map(e => e.s);
    const N = kept.length;
    const ranks = ribbonRanks(kept, P);
    const byName = memberColors(kept.map(s => s.name), o);
    const colors = kept.map(s => byName.get(s.name) as string);
    box.appendChild(legend(kept.map((s, j) => ({ label: s.name, color: colors[j] }))));
    const measure = spec.measure || "Value";
    const holder = div("am-ribbon-holder");
    const h = Math.round(clamp(N * 34 + 34, 170, 330));
    holder.style.minHeight = `${h}px`;
    box.appendChild(holder);
    if (kept.length < spec.series.length) box.appendChild(div("am-chart-note", `The ${N} biggest of ${spec.series.length} shown`));
    onWidth(holder, width => {
        const top = 4, bottom = 22, side = 2;
        const pw = width - side * 2, ph = h - top - bottom;
        const slot = pw / P, cw = clamp(slot * 0.42, 5, 44);
        const cx = (p: number): number => side + slot * (p + 0.5);
        const gap = N > 5 ? 2 : 3;
        const sums = spec.periods.map((_, p) => kept.reduce((t, s) => t + Math.max(0, s.values[p] ?? 0), 0));
        const maxSum = Math.max(...sums, 0);
        const k = maxSum > 0 ? (ph - gap * (N - 1) - N * 2) / maxSum : 0;
        // segment boxes: [y0, y1] per member and period (null = no value)
        const seg: Array<Array<[number, number] | null>> = kept.map(() => new Array<[number, number] | null>(P).fill(null));
        for (let p = 0; p < P; p++) {
            const members = kept.map((_, j) => j).filter(j => ranks[j][p] !== null).sort((a, b) => (ranks[a][p] as number) - (ranks[b][p] as number) || a - b);
            const heights = members.map(j => Math.max(2, Math.max(0, kept[j].values[p] as number) * k));
            const stack = heights.reduce((t, x) => t + x, 0) + gap * Math.max(0, members.length - 1);
            let yy = top + ph - stack;
            members.forEach((j, m) => { seg[j][p] = [yy, yy + heights[m]]; yy += heights[m] + gap; });
        }
        const root = svg("svg", { width, height: h, viewBox: `0 0 ${width} ${h}`, class: "am-ribbon-svg", role: "img" });
        root.setAttribute("aria-label", `${spec.title || "Ranking"}: ${N} members ranked across ${P} periods, ${spec.periods[0]} to ${spec.periods[P - 1]}`);
        const groups = kept.map(s => svg("g", { class: "am-ribbon-member", "data-member": s.name }));
        const focus = (j: number | null): void => groups.forEach((g, i) => g.classList.toggle("am-dim", j !== null && i !== j));
        const rankText = (j: number, p: number): string => {
            const r = ranks[j][p];
            const present = kept.filter(s => s.values[p] !== null).length;
            return r === null ? "no value" : `${measure} ${kept[j].displays[p]} · rank ${r} of ${present}`;
        };
        kept.forEach((s, j) => {
            const g = groups[j];
            // bands first (behind the segments)
            for (let p = 0; p + 1 < P; p++) {
                const a = seg[j][p], b = seg[j][p + 1];
                if (!a || !b) continue;
                const x1 = cx(p) + cw / 2, x2 = cx(p + 1) - cw / 2, xm = (x1 + x2) / 2;
                const d = `M${x1.toFixed(1)} ${a[0].toFixed(1)} C${xm.toFixed(1)} ${a[0].toFixed(1)} ${xm.toFixed(1)} ${b[0].toFixed(1)} ${x2.toFixed(1)} ${b[0].toFixed(1)} L${x2.toFixed(1)} ${b[1].toFixed(1)} C${xm.toFixed(1)} ${b[1].toFixed(1)} ${xm.toFixed(1)} ${a[1].toFixed(1)} ${x1.toFixed(1)} ${a[1].toFixed(1)} Z`;
                const band = svg("path", { d, fill: colors[j], "fill-opacity": 0.32, class: "am-ribbon-band" });
                band.addEventListener("mousemove", ev => { focus(j); o.tooltip.show(ev, s.name, [[spec.periods[p], rankText(j, p), colors[j]], [spec.periods[p + 1], rankText(j, p + 1), colors[j]]]); });
                band.addEventListener("mouseleave", () => { focus(null); o.tooltip.hide(); });
                g.appendChild(band);
            }
            for (let p = 0; p < P; p++) {
                const a = seg[j][p];
                if (!a) continue;
                const rect = svg("rect", { x: (cx(p) - cw / 2).toFixed(1), y: a[0].toFixed(1), width: cw.toFixed(1), height: Math.max(1, a[1] - a[0]).toFixed(1), rx: Math.min(3, cw / 4), fill: colors[j], class: "am-ribbon-seg", "data-period": spec.periods[p], "data-rank": String(ranks[j][p]) });
                rect.addEventListener("mousemove", ev => { focus(j); o.tooltip.show(ev, `${s.name}, ${spec.periods[p]}`, [[measure, s.displays[p], colors[j]], ["Rank", `${ranks[j][p]} of ${kept.filter(x => x.values[p] !== null).length}`]]); });
                rect.addEventListener("mouseleave", () => { focus(null); o.tooltip.hide(); });
                g.appendChild(rect);
                // the value inside the segment when it fits
                const txt = s.displays[p], tw = textWidth(txt, 9.5);
                if (a[1] - a[0] >= 13 && tw + 4 <= cw) {
                    const tl = svgText(txt, { x: cx(p).toFixed(1), y: ((a[0] + a[1]) / 2 + 3.3).toFixed(1), "text-anchor": "middle", class: "am-ribbon-value", fill: inkOn(colors[j]) });
                    tl.setAttribute("pointer-events", "none");
                    g.appendChild(tl);
                }
            }
            root.appendChild(g);
        });
        // period labels, thinned to fit
        const widest = Math.max(...spec.periods.map(l => textWidth(l))) + 8;
        const every = Math.max(1, Math.ceil(widest / slot));
        for (let p = 0; p < P; p += every) {
            const w = textWidth(spec.periods[p]);
            const x = clamp(cx(p), w / 2 + 1, width - w / 2 - 1);
            root.appendChild(svgText(spec.periods[p], { x: x.toFixed(1), y: h - 6, "text-anchor": "middle", class: "am-tick" }));
        }
        holder.style.minHeight = "";
        holder.replaceChildren(root);
    });
    return box;
}

// ------------------------------------------------------------------ stacked columns: each period's total, split by member
// One column per period; its segments are the members (same order and colour in every column, biggest overall
// at the bottom, "Other" on top in the context colour). The total sits above each column when it fits.
function columns(spec: ColumnSpec, o: ChartOptions): HTMLElement {
    const box = div("am-column");
    const P = spec.periods.length, N = spec.series.length;
    const byName = memberColors(spec.series.filter(e => !e.other).map(e => e.name), o);
    // one series (the columns of one breakdown): the main color, no legend needed
    const colors = spec.series.map(e => (e.other ? o.context : N === 1 ? o.main : byName.get(e.name) as string));
    if (N > 1) box.appendChild(legend(spec.series.map((e, j) => ({ label: e.name, color: colors[j], muted: e.other === true }))));
    const holder = div("am-column-holder");
    const h = Math.round(clamp(o.lineHeight + 50, 180, 380));
    holder.style.minHeight = `${h}px`;
    box.appendChild(holder);
    const totals = spec.totals.values.map(v => v ?? 0);
    const ticks = niceTicks(0, Math.max(0, ...totals));
    const indian = isIndian([...spec.totals.displays, ...spec.series.flatMap(e => e.displays)]);
    // Labels that don't fit side by side: months are thinned (the order says which is which); names of
    // members (columns of one breakdown) are all kept, slanted and shortened, the full name in a tooltip.
    const named = N === 1;
    const cut = (l: string): string => (l.length > 16 ? `${l.slice(0, 15)}…` : l);
    onWidth(holder, width => {
        const left = Math.max(...ticks.map(t => tick(t, spec.unit, indian).length)) * 6.2 + 10, right = 6, top = 16;
        const slotGuess = Math.max(10, width - left - right) / P;
        const slant = named && Math.max(...spec.periods.map(l => textWidth(cut(l)))) + 8 > slotGuess;
        const bottom = slant ? Math.round(clamp(Math.max(...spec.periods.map(l => textWidth(cut(l)))) * 0.6 + 14, 22, 84)) : 22;
        const H = h + bottom - 22;
        const pw = Math.max(10, width - left - right), ph = Math.max(10, H - top - bottom);
        const hi = ticks[ticks.length - 1] || 1;
        const y = (v: number): number => top + ph - (v / hi) * ph;
        const slot = pw / P, cw = clamp(slot * 0.62, 4, 56);
        const cx = (p: number): number => left + slot * (p + 0.5);
        const root = svg("svg", { width, height: H, viewBox: `0 0 ${width} ${H}`, class: "am-column-svg", role: "img" });
        root.setAttribute("aria-label", `${spec.title || "Stacked columns"}: ${P} periods, ${spec.periods[0]} to ${spec.periods[P - 1]}, each split into ${N} parts`);
        for (const t of ticks) {
            root.appendChild(svg("line", { x1: left, x2: left + pw, y1: y(t), y2: y(t), class: t === 0 ? "am-axis-zero" : "am-grid" }));
            root.appendChild(svgText(tick(t, spec.unit, indian), { x: left - 6, y: y(t) + 3.5, "text-anchor": "end", class: "am-tick" }));
        }
        const groups = spec.series.map(e => svg("g", { class: "am-column-member", "data-member": e.name }));
        const focus = (j: number | null): void => groups.forEach((g, i) => g.classList.toggle("am-dim", j !== null && i !== j));
        const share = (v: number, p: number): string => (totals[p] > 0 ? ` (${pct(v / totals[p])})` : "");
        for (let p = 0; p < P; p++) {
            let base = 0;
            spec.series.forEach((e, j) => {
                const v = e.values[p];
                if (v === null || v <= 0) return;
                const y1 = y(base + v), y0 = y(base);
                base += v;
                const rect = svg("rect", { x: (cx(p) - cw / 2).toFixed(1), y: y1.toFixed(1), width: cw.toFixed(1), height: Math.max(0.5, y0 - y1).toFixed(1), fill: colors[j],
                    stroke: o.surface, "stroke-width": 0.75, class: "am-column-seg", "data-period": spec.periods[p] });
                rect.addEventListener("mousemove", ev => {
                    focus(j);
                    o.tooltip.show(ev, spec.periods[p], N > 1 ? [[e.name, `${e.displays[p]}${share(v, p)}`, colors[j]], ["Total", spec.totals.displays[p]]] : [[e.name, e.displays[p], colors[j]]]);
                });
                rect.addEventListener("mouseleave", () => { focus(null); o.tooltip.hide(); });
                groups[j].appendChild(rect);
                // the value inside the segment when it fits
                const txt = e.displays[p];
                if (o.showValues && y0 - y1 >= 13 && textWidth(txt, 9.5) + 4 <= cw) {
                    const tl = svgText(txt, { x: cx(p).toFixed(1), y: ((y0 + y1) / 2 + 3.3).toFixed(1), "text-anchor": "middle", class: "am-column-value", fill: inkOn(colors[j]) });
                    tl.setAttribute("pointer-events", "none");
                    groups[j].appendChild(tl);
                }
            });
        }
        groups.forEach(g => root.appendChild(g));
        // totals above the columns, when every one of them fits
        if (spec.totals.displays.every(d => textWidth(d, 9.5) + 2 <= slot)) {
            spec.totals.values.forEach((v, p) => { if (v !== null) root.appendChild(svgText(spec.totals.displays[p], { x: cx(p).toFixed(1), y: (y(v) - 4).toFixed(1), "text-anchor": "middle", class: "am-column-total" })); });
        }
        if (slant) {
            for (let p = 0; p < P; p++) {
                const t = svgText(cut(spec.periods[p]), { x: cx(p).toFixed(1), y: (top + ph + 12).toFixed(1), "text-anchor": "end", class: "am-tick", transform: `rotate(-35 ${cx(p).toFixed(1)} ${(top + ph + 12).toFixed(1)})` });
                const full = svg("title"); full.textContent = spec.periods[p]; t.appendChild(full);
                root.appendChild(t);
            }
        } else {
            // period labels, thinned to fit
            const widest = Math.max(...spec.periods.map(l => textWidth(l))) + 8;
            const every = Math.max(1, Math.ceil(widest / slot));
            for (let p = 0; p < P; p += every) {
                const w = textWidth(spec.periods[p]);
                const x = clamp(cx(p), w / 2 + 1, width - w / 2 - 1);
                root.appendChild(svgText(spec.periods[p], { x: x.toFixed(1), y: H - 6, "text-anchor": "middle", class: "am-tick" }));
            }
        }
        holder.style.minHeight = "";
        holder.replaceChildren(root);
    });
    return box;
}

// ------------------------------------------------------------------ gantt: start to end per row
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayDate = (d: number): Date => new Date(d * 86400000);
const fmtDay = (d: number): string => { const t = dayDate(d); return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
// Axis ticks from the first start to the last end: days, weeks, months, quarters or years by the span.
export function ganttTicks(from: number, to: number, maxTicks: number): Array<{ day: number; label: string }> {
    const span = to - from;
    for (const step of [1, 2, 7, 14]) {
        if (span / step > maxTicks * 1.5 + 2) continue;
        let d = from;
        if (step >= 7) { const dow = (dayDate(d).getUTCDay() + 6) % 7; d += dow ? 7 - dow : 0; }   // Mondays
        const list: Array<{ day: number; label: string }> = [];
        for (; d <= to && list.length < 400; d += step) { const t = dayDate(d); list.push({ day: d, label: `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}` }); }
        if (list.length <= maxTicks) return list;
    }
    // months (1, 2, 3, 6) and years (1, 2, 5, 10), counted as months since year 0
    const s = dayDate(from);
    const first = s.getUTCFullYear() * 12 + s.getUTCMonth() + (s.getUTCDate() > 1 ? 1 : 0);
    for (const step of [1, 2, 3, 6, 12, 24, 60, 120]) {
        let M = first;
        while (M % step !== 0) M++;
        const list: Array<{ day: number; label: string }> = [];
        for (; list.length < 400; M += step) {
            const yy = Math.floor(M / 12), mm = M % 12;
            const d = Math.round(Date.UTC(yy, mm, 1) / 86400000);
            if (d > to) break;
            list.push({ day: d, label: step >= 12 ? String(yy) : mm === 0 || !list.length ? `${MONTHS[mm]} ${yy}` : MONTHS[mm] });
        }
        if (list.length <= maxTicks) return list.length ? list : [{ day: from, label: fmtDay(from) }];
    }
    return [{ day: from, label: fmtDay(from) }];
}
function gantt(spec: GanttSpec, o: ChartOptions): HTMLElement {
    const box = div("am-gantt");
    const tasks = spec.tasks.map(t => ({ ...t, s: dayNumber(t.start) as number, e: (dayNumber(t.end) as number) + 1 }));  // the end day is included
    const from = Math.min(...tasks.map(t => t.s)), to = Math.max(...tasks.map(t => t.e));
    const span = Math.max(1, to - from);
    const at = (d: number): number => ((d - from) / span) * 100;
    // Bars are colored by their group (the answer's coarser column, e.g. the area of each route): the 8
    // groups with the most rows get a color each, any others share the "other" color. With no group in
    // the answer every bar is one color: there is no category to tell apart.
    const GANTT_GROUPS = 8;
    const counts = new Map<string, number>();
    tasks.forEach(t => { if (t.group) counts.set(t.group, (counts.get(t.group) || 0) + 1); });
    const ranked = Array.from(counts.entries()).map(([g, n], i) => ({ g, n, i })).sort((a, b) => b.n - a.n || a.i - b.i).map(x => x.g);
    const colored = ranked.slice(0, ranked.length > GANTT_GROUPS ? GANTT_GROUPS - 1 : GANTT_GROUPS);
    const groupColors = memberColors(colored, o);
    const byGroup = ranked.length > 0;
    const colorOf = (g?: string): string => (!byGroup || !g ? o.main : groupColors.get(g) || o.context);
    if (byGroup) {
        const rest = ranked.length - colored.length;
        box.appendChild(legend([...colored.map(g => ({ label: g, color: colorOf(g) })), ...(rest ? [{ label: `${rest} other groups`, color: o.context, muted: true }] : [])]));
    }
    const longest = Math.max(...tasks.map(t => t.label.length), 4);
    box.style.setProperty("--am-gantt-label", `min(38%, ${(Math.min(32, longest) * 0.56 + 0.8).toFixed(2)}em)`);
    const rowH = clamp(o.gantt.rowHeight, 16, 44);
    box.style.setProperty("--am-gantt-row", `${rowH}px`);
    const head = div("am-gantt-head");
    const axis = div("am-gantt-axis");
    head.append(div("am-gantt-corner"), axis);
    const body = div("am-gantt-body");
    const VISIBLE = 12;
    if (tasks.length > VISIBLE) {
        body.style.maxHeight = `${(VISIBLE + 0.5) * rowH}px`;   // half a row peeks out: there is more below
        body.classList.add("am-gantt-scroll");
        body.tabIndex = 0;   // scrollable by keyboard
        body.setAttribute("aria-label", `${tasks.length} rows, scroll for more`);
    }
    const inner = div("am-gantt-inner");
    const grid = div("am-gantt-grid");
    inner.appendChild(grid);
    for (const t of tasks) {
        const row = div("am-gantt-row");
        const label = div("am-gantt-label", t.label);
        label.title = t.label;
        const track = div("am-gantt-track");
        const bar = div("am-gantt-bar");
        const color = colorOf(t.group);
        bar.style.left = `${at(t.s)}%`;
        bar.style.width = `max(3px, ${(at(t.e) - at(t.s)).toFixed(3)}%)`;
        if (o.gantt.progress && typeof t.progress === "number") {
            bar.classList.add("am-gantt-has-progress");
            const rest = div("am-gantt-rest"); rest.style.background = color;
            const done = div("am-gantt-done"); done.style.background = color; done.style.width = `${(t.progress * 100).toFixed(1)}%`;
            bar.append(rest, done);
        } else bar.style.background = color;
        const days = t.e - t.s;
        const lines: Array<[string, string, string?]> = [
            ["From", fmtDay(t.s)], ["To", fmtDay(t.e - 1)], ["Days", days.toLocaleString("en-US")],
            ...(t.group ? [["Group", t.group, color] as [string, string, string?]] : []),
            ...(typeof t.progress === "number" ? [["Progress", pct(t.progress)] as [string, string]] : []),
            ...(t.status ? [["Status", t.status] as [string, string]] : [])
        ];
        bar.setAttribute("role", "img");
        bar.setAttribute("aria-label", `${t.label}: ${fmtDay(t.s)} to ${fmtDay(t.e - 1)}`);
        row.addEventListener("mousemove", ev => o.tooltip.show(ev, t.label, lines));
        row.addEventListener("mouseleave", () => o.tooltip.hide());
        track.appendChild(bar);
        row.append(label, track);
        inner.appendChild(row);
    }
    body.appendChild(inner);
    box.append(head, body);
    const notes: string[] = [];
    if (spec.total && spec.total > tasks.length + (spec.dropped || 0)) notes.push(`${tasks.length.toLocaleString("en-US")} of ${spec.total.toLocaleString("en-US")} shown`);
    if (spec.dropped) notes.push(`${spec.dropped.toLocaleString("en-US")} ${spec.dropped === 1 ? "task" : "tasks"} without valid dates left out`);
    if (notes.length) box.appendChild(div("am-chart-note am-gantt-note", notes.join(". ")));
    // the time axis and its grid lines depend on the track's width
    onWidth(axis, width => {
        const ticks = ganttTicks(from, to - 1, Math.max(2, Math.floor(width / 62)));
        axis.replaceChildren();
        grid.replaceChildren();
        for (const tk of ticks) {
            const p = at(tk.day);
            const lab = div("am-gantt-tick", tk.label);
            lab.style.left = `${p}%`;
            if (p < 6) lab.classList.add("am-start");
            else if (p > 94) lab.classList.add("am-end");
            axis.appendChild(lab);
            const line = div("am-gantt-gridline");
            line.style.left = `${p}%`;
            grid.appendChild(line);
        }
    });
    return box;
}

// ------------------------------------------------------------------ waterfall: from one level, through its changes, to the next
// One row per bar (long member names stay readable in a narrow visual): a level (start, end) stands on zero
// in the main color; a change floats from the level before it, in the increase or decrease color, with a
// dashed link from where the bar before it ended. Every value is the bridge's; only the running level
// shown in a tooltip is worked out here, from those values.
function waterfall(spec: WaterfallSpec, o: ChartOptions): HTMLElement | null {
    const levels = waterfallLevels(spec.items);
    if (!levels) return null;
    const box = div("am-waterfall");
    const ends = levels.flatMap(l => [l.from, l.to]);
    // The levels a change moves between (a total's own value, not its zero base)
    const moved = levels.flatMap((l, i) => (spec.items[i].kind === "total" ? [l.to] : [l.from, l.to]));
    const mLo = Math.min(...moved), mHi = Math.max(...moved);
    // Changes that are small next to the totals (a month's change against its total) would be slivers on a
    // scale from zero: the scale then starts below the lowest level, the totals are cut at the left edge,
    // and a note says so.
    const zoom = mLo > 0 && mHi > mLo && mHi - mLo < mHi * 0.5;
    let lo = Math.min(0, ...ends), hi = Math.max(0, ...ends);
    if (zoom) { const t = niceTicks(Math.max(0, mLo - (mHi - mLo) * 0.35), mHi); lo = t[0]; hi = mHi; }
    const span = hi - lo || 1;
    const at = (v: number): number => ((v - lo) / span) * 100;
    const up = "var(--am-rise)", down = "var(--am-fall)";
    box.appendChild(legend([{ label: "Increase", color: up }, { label: "Decrease", color: down }, { label: "Total", color: o.main }]));
    const list = div("am-bars am-waterfall-rows");
    barColumns(list, spec.items.map(it => ({ label: it.label, value: it.value, display: it.display })));
    const indian = isIndian(spec.items.map(it => it.display));
    spec.items.forEach((it, i) => {
        const { from, to } = levels[i];
        const row = div(`am-bar-row am-wf-row am-wf-${it.kind}${it.other ? " am-wf-other" : ""}`);
        row.appendChild(div("am-bar-label", it.label)).title = it.label;
        const track = div("am-bar-track am-wf-track");
        if (lo < 0) { const z = div("am-wf-zero"); z.style.left = `${at(0)}%`; track.appendChild(z); }
        const fill = div(`am-bar-fill am-wf-bar${it.kind === "delta" ? (it.value < 0 ? " am-down-fill" : " am-up-fill") : ""}`);
        if (it.kind === "total") fill.style.background = o.main;
        const a = Math.max(lo, Math.min(from, to)), b = Math.max(from, to);
        if (it.kind === "total" && zoom && lo > 0) fill.classList.add("am-wf-cut");
        fill.style.left = `${at(a)}%`;
        fill.style.width = `${Math.max(at(b) - at(a), it.value !== 0 ? 0.6 : 0)}%`;
        track.appendChild(fill);
        // the link from the bar above: where it ended is where this one starts
        if (i > 0) { const link = div("am-wf-link"); link.style.left = `${at(levels[i - 1].to)}%`; track.appendChild(link); }
        row.appendChild(track);
        if (o.showValues) row.appendChild(div(`am-bar-value${it.kind === "delta" ? (it.value < 0 ? " am-down" : it.value > 0 ? " am-up" : "") : ""}`, it.display));
        const lines: Array<[string, string, string?]> = it.kind === "total"
            ? [["Level", it.display, o.main]]
            : [[it.value < 0 ? "Decrease" : "Increase", it.display, it.value < 0 ? down : up], ["Level after", tick(to, spec.unit, indian)]];
        row.addEventListener("mousemove", ev => o.tooltip.show(ev, it.label, lines));
        row.addEventListener("mouseleave", () => o.tooltip.hide());
        row.setAttribute("role", "listitem");
        row.setAttribute("aria-label", `${it.label}: ${it.kind === "total" ? "" : it.value < 0 ? "decrease " : "increase "}${it.display}`);
        list.appendChild(row);
    });
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", spec.title || "Waterfall");
    if (!o.showValues) list.classList.add("am-bars-novalues");
    box.appendChild(list);
    if (zoom && lo > 0) box.appendChild(div("am-chart-note", `The bars start at ${tick(lo, spec.unit, indian)}, not 0, so the changes can be seen. Totals are cut at the left edge.`));
    return box;
}

// ------------------------------------------------------------------ decomposition tree
// The measure's total on the left; each column breaks the expanded node of the column before it down by
// the next level, biggest first. One expanded node per column (like Power BI's decomposition tree);
// columns are built only when opened, and long columns show 10 at a time.
const TREE_PAGE = 10;
function tree(spec: TreeSpec, o: ChartOptions): HTMLElement {
    const box = div("am-tree");
    const scroller = div("am-tree-scroll");
    const cols = div("am-tree-cols");
    scroller.appendChild(cols);
    box.appendChild(scroller);
    const path: number[] = [];
    const limits = new Map<string, number>();
    const levelName = (L: number): string => { const n = spec.levels[L] || `Level ${L + 1}`; return n.charAt(0).toUpperCase() + n.slice(1); };
    const nodesAt = (L: number): TreeNode[] | null => {
        let nodes: TreeNode[] | undefined = spec.root;
        for (let i = 0; i < L; i++) { const pick: TreeNode | undefined = nodes?.[path[i]]; nodes = pick?.children; }
        return nodes && nodes.length ? nodes : null;
    };
    const parentAt = (L: number): { label: string; value: number } => (L === 0 ? { label: spec.measure, value: spec.total.value } : (nodesAt(L - 1) as TreeNode[])[path[L - 1]]);
    const shareOf = (L: number, node: TreeNode, nodes: TreeNode[]): number => {
        const parent = parentAt(L).value;
        if (parent > 0 && node.value >= 0) return node.value / parent;
        const pos = nodes.reduce((t, n) => t + Math.max(0, n.value), 0);
        return pos > 0 ? Math.max(0, node.value) / pos : 0;
    };
    // root column: the measure and its total
    const rootCol = div("am-tree-col am-tree-col-root");
    rootCol.appendChild(div("am-tree-head", spec.measure));
    const rootNode = div("am-tree-node am-tree-root");
    const rootTop = div("am-tree-node-top");
    rootTop.append(div("am-tree-label", "Total"));
    const rootBottom = div("am-tree-node-bottom");
    const rootBar = div("am-tree-bar"), rootFill = div("am-tree-fill");
    rootFill.style.width = "100%"; rootFill.style.background = o.main;
    rootBar.appendChild(rootFill);
    rootBottom.append(rootBar, div("am-tree-value", spec.total.display));
    rootNode.append(rootTop, rootBottom);
    if (spec.total.full) rootNode.title = spec.total.full;
    rootCol.appendChild(rootNode);
    cols.appendChild(rootCol);

    const focusNode = (L: number, i: number): void => {
        const col = cols.children[L + 1] as HTMLElement | undefined;
        const btn = col?.querySelector<HTMLButtonElement>(`.am-tree-node[data-index="${i}"]`);
        if (btn) { setRoving(L, i); btn.focus(); }
    };
    const setRoving = (L: number, i: number): void => {
        const col = cols.children[L + 1] as HTMLElement | undefined;
        col?.querySelectorAll<HTMLButtonElement>(".am-tree-node").forEach(b => { b.tabIndex = Number(b.dataset.index) === i ? 0 : -1; });
    };
    const column = (L: number): HTMLElement | null => {
        const nodes = nodesAt(L);
        if (!nodes) return null;
        const key = path.slice(0, L).join(".");
        const limit = limits.get(key) || TREE_PAGE;
        const col = div("am-tree-col");
        col.dataset.level = String(L);
        const head = div("am-tree-head", levelName(L));
        if (L > 0) head.appendChild(div("am-tree-sub", `in ${parentAt(L).label}`));
        col.appendChild(head);
        const list = div("am-tree-list");
        list.setAttribute("role", "group");
        list.setAttribute("aria-label", L > 0 ? `${levelName(L)} in ${parentAt(L).label}` : levelName(L));
        const focusIndex = path[L] !== undefined && path[L] < limit ? path[L] : 0;
        nodes.slice(0, limit).forEach((n, i) => {
            const kids = !!n.children?.length && L + 1 < 8;
            const b = document.createElement("button");
            b.type = "button";
            b.className = `am-tree-node${path[L] === i ? " am-open" : ""}${kids ? "" : " am-leaf"}`;
            b.dataset.index = String(i);
            b.tabIndex = i === focusIndex ? 0 : -1;
            if (kids) b.setAttribute("aria-expanded", String(path[L] === i));
            const share = shareOf(L, n, nodes);
            // label (and an arrow when it breaks down further) over a bar of its share, its value and percent
            const top = div("am-tree-node-top");
            top.appendChild(div("am-tree-label", n.label));
            if (kids) top.appendChild(div("am-tree-chev", "›"));
            const bottom = div("am-tree-node-bottom");
            const bar = div("am-tree-bar"), fill = div("am-tree-fill");
            fill.style.width = `${clamp(share, 0, 1) * 100}%`;
            fill.style.background = o.main;
            bar.appendChild(fill);
            bottom.append(bar, div("am-tree-value", n.display));
            if (o.treePercent) bottom.appendChild(div("am-tree-pct", pct(share)));
            b.append(top, bottom);
            b.setAttribute("aria-label", `${n.label}, ${n.display}, ${pct(share)} of ${parentAt(L).label}${kids ? `, by ${levelName(L + 1).toLowerCase()}` : ""}`);
            b.title = n.full && n.full !== n.display ? `${n.label}: ${n.full}` : n.label;
            if (kids) b.addEventListener("click", () => toggle(L, i));
            b.addEventListener("keydown", ev => {
                const count = Math.min(limit, nodes.length);
                if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); focusNode(L, clamp(i + (ev.key === "ArrowDown" ? 1 : -1), 0, count - 1)); }
                else if (ev.key === "Home" || ev.key === "End") { ev.preventDefault(); focusNode(L, ev.key === "Home" ? 0 : count - 1); }
                else if (ev.key === "ArrowRight" && kids) { ev.preventDefault(); if (path[L] !== i) toggle(L, i); focusNode(L + 1, path[L + 1] ?? 0); }
                else if (ev.key === "ArrowLeft" && L > 0) { ev.preventDefault(); focusNode(L - 1, path[L - 1]); }
            });
            b.addEventListener("focus", () => setRoving(L, i));
            list.appendChild(b);
        });
        col.appendChild(list);
        if (nodes.length > limit) {
            const more = document.createElement("button");
            more.type = "button";
            more.className = "am-tree-more";
            more.textContent = `Show ${Math.min(TREE_PAGE, nodes.length - limit)} more (${(nodes.length - limit).toLocaleString("en-US")} left)`;
            more.addEventListener("click", () => {
                limits.set(key, limit + TREE_PAGE);
                const fresh = column(L);
                if (fresh) { col.replaceWith(fresh); focusNode(L, limit); }
            });
            col.appendChild(more);
        }
        return col;
    };
    const rebuildAfter = (L: number): void => {
        while (cols.children.length > L + 1) cols.lastElementChild?.remove();
        for (let i = L; ; i++) {
            const col = column(i);
            if (!col) break;
            cols.appendChild(col);
            if (path[i] === undefined) break;
        }
    };
    const toggle = (L: number, i: number): void => {
        o.tooltip.hide();
        if (path[L] === i) path.length = L; else { path.length = L; path[L] = i; }
        // the clicked column keeps its buttons (and focus); only its open marks change
        const col = cols.children[L + 1] as HTMLElement | undefined;
        col?.querySelectorAll<HTMLButtonElement>(".am-tree-node").forEach(b => {
            const open = Number(b.dataset.index) === path[L];
            b.classList.toggle("am-open", open);
            if (b.hasAttribute("aria-expanded")) b.setAttribute("aria-expanded", String(open));
        });
        rebuildAfter(L + 1);
        // bring the newly opened column into view inside the chart (never scroll the page)
        const last = cols.lastElementChild as HTMLElement | null;
        if (last && scroller.scrollWidth > scroller.clientWidth) scroller.scrollLeft = Math.max(0, last.offsetLeft + last.offsetWidth - scroller.clientWidth);
    };
    rebuildAfter(0);
    // narrow cards: the total moves into a line above the columns, so two levels fit side by side
    const totalLine = div("am-tree-total");
    totalLine.append(div("am-tree-total-name", spec.measure), div("am-tree-value", spec.total.display));
    box.insertBefore(totalLine, scroller);
    onWidth(box, width => { box.classList.toggle("am-tree-narrow", width < 520); box.classList.toggle("am-tree-tiny", width < 300); });
    if (spec.partial) box.appendChild(div("am-chart-note", `Partial: ${spec.partial.shown.toLocaleString("en-US")} of ${spec.partial.total.toLocaleString("en-US")} rows`));
    return box;
}

// ------------------------------------------------------------------ more bars than fit: pages
// First / Previous / Next / Last, like the list; every page uses the same scale.
function pagedBars(items: ChartPoint[], per: number, total: number, draw: (page: ChartPoint[]) => HTMLElement): HTMLElement {
    const box = div("am-chart-pages");
    const holder = div("am-chart-page");
    const nav = div("am-pager");
    const mk = (text: string, title: string): HTMLButtonElement => {
        const b = document.createElement("button");
        b.className = "am-page-btn"; b.type = "button"; b.textContent = text; b.title = title; b.setAttribute("aria-label", title);
        nav.appendChild(b);
        return b;
    };
    const first = mk("«", "First page"), back = mk("‹", "Previous page");
    const info = div("am-page-info");
    info.setAttribute("aria-live", "polite");
    nav.appendChild(info);
    const next = mk("›", "Next page"), last = mk("»", "Last page");
    const pages = Math.ceil(items.length / per);
    let current = 0;
    const show = (n: number): void => {
        current = clamp(n, 0, pages - 1);
        const from = current * per, to = Math.min(items.length, from + per);
        const pressed = document.activeElement;
        holder.replaceChildren(draw(items.slice(from, to)));
        info.textContent = `${(from + 1).toLocaleString("en-US")}–${to.toLocaleString("en-US")} of ${Math.max(total, items.length).toLocaleString("en-US")}`;
        first.disabled = back.disabled = current === 0;
        next.disabled = last.disabled = current === pages - 1;
        if (pressed instanceof HTMLButtonElement && pressed.disabled) (current === 0 ? next : back).focus({ preventScroll: true });
    };
    first.addEventListener("click", () => show(0));
    back.addEventListener("click", () => show(current - 1));
    next.addEventListener("click", () => show(current + 1));
    last.addEventListener("click", () => show(pages - 1));
    box.append(holder, nav);
    show(0);
    return box;
}

// ------------------------------------------------------------------ entry
function build(spec: ChartSpec, o: ChartOptions): HTMLElement | null {
    const wrap = div(`am-chart am-chart-${spec.type}`);
    let body: HTMLElement | null = null;
    let note = "";
    switch (spec.type) {
        case "kpi":
            if (!spec.tiles.length) return null;
            body = kpi(spec, o);
            break;
        case "line": case "area": {
            const hasNumbers = spec.series.some(s => s.points.some(p => p.value !== null && Number.isFinite(p.value)));
            if (!hasNumbers) return null;
            body = trend(spec, o);
            break;
        }
        case "gauge": body = gauge(spec, o); break;
        case "ribbon": body = ribbon(spec, o); break;
        case "column": body = columns(spec, o); break;
        case "gantt": body = gantt(spec, o); break;
        case "tree": body = tree(spec, o); break;
        case "waterfall": body = waterfall(spec, o); break;
        case "bar": case "diverging": {
            const items = spec.items.filter(x => x.value !== null && Number.isFinite(x.value));
            if (!items.length) return null;
            const slices = spec.type === "bar" ? pieSlices({ ...spec, items }, o) : null;
            if (slices) { body = donut(slices, o); wrap.classList.add("am-chart-pie"); break; }
            const per = Math.max(3, o.maxBars);
            const updown = spec.type === "diverging" || items.some(x => (x.value ?? 0) < 0);
            const draw = (page: ChartPoint[]): HTMLElement => (updown ? diverging(page, o, items) : bars(page, o, items));
            const total = typeof spec.total === "number" ? spec.total : 0;
            if (items.length <= per) {
                body = draw(items);
                if (total > items.length) note = `${items.length} of ${total.toLocaleString("en-US")} shown`;
            } else {
                body = pagedBars(items, per, total || items.length, draw);
                if (total > spec.items.length) note = `Bars for the first ${spec.items.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
            }
            break;
        }
        default: return null;
    }
    if (!body) return null;
    if (spec.title) wrap.appendChild(div("am-chart-title", spec.title));
    wrap.appendChild(body);
    if (note) wrap.appendChild(div("am-chart-note", note));
    return wrap;
}
export function renderChart(spec: ChartSpec | null, o: ChartOptions): HTMLElement | null {
    if (!spec) return null;
    try { return build(spec, o); } catch (error) { warn("chart not drawn", error); return null; }
}
