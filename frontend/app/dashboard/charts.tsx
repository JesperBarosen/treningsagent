"use client";

// Recharts charts for the dashboard. Every value plotted comes straight from
// the backend; the charts only position it. Colours are CSS variables from
// globals.css, so they follow light and dark mode.

import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { SPORTS, type Grade, type Progression, type Sport, type TrainingLoad } from "@/lib/api";
import { HIDE_IN_DISCREET } from "@/lib/discreet";
import { formatPace, nf, shortDate } from "@/lib/format";
import { gradeSwatch } from "@/lib/grades";

const RUN = "var(--chart-run)";
const CLIMB = "var(--chart-climb)";
const MUTED = "var(--ink-muted)";
const LINE = "var(--line)";
const SURFACE = "var(--surface)";

const AXIS_TICK = { fill: MUTED, fontSize: 12 };
const BAR_SIZE = 20; // under the 24px cap; the rest of the slot is air
const GAP = 2; // surface gap between stacked segments

// --- Shared pieces -------------------------------------------------------------

/** A y-axis value label we render ourselves, so discreet mode can hide it by
 *  our own attribute instead of Recharts' internal classes. Same look as AXIS_TICK. */
export function ValueTick({
  x,
  y,
  payload,
  format,
}: {
  x?: number | string;
  y?: number | string;
  payload?: { value: number };
  format: (v: number) => string;
}) {
  if (payload === undefined) return null;
  return (
    <text
      {...HIDE_IN_DISCREET}
      x={Number(x)}
      y={Number(y)}
      dy="0.355em"
      textAnchor="end"
      fill={MUTED}
      fontSize={12}
      className="tabular-nums"
    >
      {format(payload.value)}
    </text>
  );
}

/** The tooltip card: values lead, series names follow, keyed by a short line.
 *  Hidden in discreet mode, like the axis values. */
function TooltipCard({ title, rows }: { title: string; rows: { key: ReactNode; name: string; value: string }[] }) {
  return (
    <div
      {...HIDE_IN_DISCREET}
      className="rounded-md border border-line bg-elevated px-3 py-2 text-meta shadow-sheet"
    >
      <p className="mb-1 font-medium text-ink-muted">{title}</p>
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-2">
            {r.key}
            <span className="font-semibold text-ink tabular-nums">{r.value}</span>
            <span className="text-ink-muted">{r.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LineKey({ colour }: { colour: string }) {
  return (
    <svg width="14" height="4" aria-hidden="true" className="shrink-0">
      <line x1="1" y1="2" x2="13" y2="2" stroke={colour} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** The box of a chart. A chart on a folded card has no width: it is drawn when
 *  the card opens, and never at 0 px, which Recharts warns about. */
function ChartBox({ className, children }: { className: string; children: ReactElement }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => setShown(el.getBoundingClientRect().width > 0);
    check();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);
  return (
    <div ref={box} className={className}>
      {shown && (
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
          {children}
        </ResponsiveContainer>
      )}
    </div>
  );
}

/** Path for a column with a rounded top (data end) and a square bottom (baseline). */
function columnPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

type BarShapeProps = { x?: number; y?: number; width?: number; height?: number; payload?: LoadRow };

// --- Weekly load, stacked by sport ---------------------------------------------

type LoadRow = { week: string; label: string; total: number } & Record<Sport, number>;

export function loadRows(load: TrainingLoad): LoadRow[] {
  return load.weekly.map((w) => ({
    week: w.week_start,
    label: shortDate(w.week_start),
    running: w.load_by_sport.running ?? 0,
    climbing: w.load_by_sport.climbing ?? 0,
    strength: w.load_by_sport.strength ?? 0,
    other: w.load_by_sport.other ?? 0,
    total: w.load,
  }));
}

/** Each sport's series colour, in the fixed stacking order (#58, #100). */
export const SPORT_COLOUR: Record<Sport, string> = {
  running: "var(--chart-run)",
  climbing: "var(--chart-climb)",
  strength: "var(--chart-strength)",
  other: "var(--chart-other)",
};

/** The series a load chart shows, in the fixed order: the filtered sport, or
 *  running and climbing plus strength and other when they have load (#100). */
export function loadSports(load: TrainingLoad, sports: readonly Sport[] = SPORTS): Sport[] {
  if (sports.length === 1) return [...sports];
  return SPORTS.filter(
    (s) => sports.includes(s) && (s === "running" || s === "climbing" || load.weekly.some((w) => (w.load_by_sport[s] ?? 0) > 0)),
  );
}

/** `sports`: the series to show (the Dashboard filter, #46); all by default,
 *  stacked in the fixed order (loadSports). */
export function WeeklyLoadChart({
  load,
  sports = SPORTS,
}: {
  load: TrainingLoad;
  sports?: readonly Sport[];
}) {
  const rows = loadRows(load);
  const shown = loadSports(load, sports);
  const both = shown.length > 1;
  return (
    <ChartBox className="h-56">
        <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap={4}>
          <CartesianGrid vertical={false} stroke={LINE} strokeWidth={1} />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: LINE }}
            interval="preserveStartEnd"
            minTickGap={8}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={44}
            tick={(p) => <ValueTick {...p} format={(v) => nf.format(v)} />}
          />
          <Tooltip
            cursor={{ fill: "var(--sunken)", opacity: 0.6 }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as LoadRow | undefined;
              if (!active || !row) return null;
              return (
                <TooltipCard
                  title={`Week of ${row.label}`}
                  rows={[
                    // Top of the stack first, as it reads in the bar.
                    ...[...shown].reverse().map((s) => ({
                      key: <LineKey colour={SPORT_COLOUR[s]} />,
                      name: s,
                      value: nf.format(row[s]),
                    })),
                    ...(both ? [{ key: <span className="w-3.5" />, name: "total", value: nf.format(row.total) }] : []),
                  ]}
                />
              );
            }}
          />
          {shown.map((s, i) => (
            <Bar
              key={s}
              dataKey={s}
              stackId="load"
              name={s[0].toUpperCase() + s.slice(1)}
              fill={SPORT_COLOUR[s]}
              barSize={BAR_SIZE}
              isAnimationActive={false}
              shape={(p: BarShapeProps) => {
                const { x = 0, y = 0, width = 0, height = 0, payload } = p;
                // A surface gap under every segment that sits on another, and a
                // rounded top only on the top segment.
                const below = payload ? shown.slice(0, i).some((b) => payload[b] > 0) : false;
                const above = payload ? shown.slice(i + 1).some((b) => payload[b] > 0) : false;
                const gap = below ? GAP : 0;
                if (height - gap <= 0) return <g />;
                return <path d={columnPath(x, y, width, height - gap, above ? 0 : 4)} fill={SPORT_COLOUR[s]} />;
              }}
            />
          ))}
        </BarChart>
    </ChartBox>
  );
}

// --- Running pace per distance band --------------------------------------------

type PaceRow = { label: string; pace: number | null; runs: number };

export function PaceChart({ rows }: { rows: PaceRow[] }) {
  return (
    <ChartBox className="h-32">
        <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={LINE} strokeWidth={1} />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: LINE }}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          {/* Reversed: faster (lower min/km) is higher up. */}
          <YAxis
            reversed
            domain={["dataMin - 0.15", "dataMax + 0.15"]}
            tickCount={3}
            tickLine={false}
            axisLine={false}
            width={44}
            tick={(p) => <ValueTick {...p} format={formatPace} />}
          />
          <Tooltip
            cursor={{ stroke: LINE, strokeWidth: 1 }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as PaceRow | undefined;
              if (!active || !row) return null;
              return (
                <TooltipCard
                  title={`Week of ${row.label}`}
                  rows={[
                    row.pace === null
                      ? { key: <LineKey colour={RUN} />, name: "no runs", value: "–" }
                      : {
                          key: <LineKey colour={RUN} />,
                          name: `/km · ${row.runs} ${row.runs === 1 ? "run" : "runs"}`,
                          value: formatPace(row.pace),
                        },
                  ]}
                />
              );
            }}
          />
          <Line
            dataKey="pace"
            stroke={RUN}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            connectNulls
            isAnimationActive={false}
            dot={{ r: 4, fill: RUN, stroke: SURFACE, strokeWidth: 2 }}
            activeDot={{ r: 5, fill: RUN, stroke: SURFACE, strokeWidth: 2 }}
          />
        </LineChart>
    </ChartBox>
  );
}

// --- Climbing: hardest send and flash grade per week ---------------------------

type GradeRow = {
  label: string;
  send: number | null;
  flash: number | null;
  sendGrade: Grade | null;
  flashGrade: Grade | null;
  sendFill: string;
  flashFill: string;
};

/** The swatch for a grade on the chart: its own colour, the scale's colour of
 *  that name, a "My gym" token, else the climbing series colour (V and Font). */
function fillFor(climbing: Progression["climbing"], grade: Grade | null, colour?: string | null): string {
  if (!grade) return CLIMB;
  const own = climbing.grade_scale_detail?.find((d) => d.name === grade)?.colour;
  return gradeSwatch(grade, colour ?? own) ?? CLIMB;
}

export function gradeRows(climbing: Progression["climbing"]): GradeRow[] {
  // Grades sit on the y axis by their place on the main gym's scale (#98). The
  // backend gives the place, so a grade from another gym or in V/Font lands
  // between the scale's own grades; an older backend only gives the name.
  const place = (g: Grade | null, level?: number | null) =>
    level ?? (g ? climbing.grade_scale.indexOf(g) + 1 || null : null);
  return climbing.weekly.map((w) => ({
    label: shortDate(w.week_start),
    send: place(w.hardest_sent, w.hardest_sent_level),
    flash: place(w.flash_grade, w.flash_level),
    sendGrade: w.hardest_sent,
    flashGrade: w.flash_grade,
    sendFill: fillFor(climbing, w.hardest_sent, w.hardest_sent_colour),
    flashFill: fillFor(climbing, w.flash_grade, w.flash_colour),
  }));
}

type DotProps = { cx?: number; cy?: number; payload?: GradeRow };

/** A grade-coloured dot with the grade ring and a surface ring. */
function SendDot({ cx, cy, payload }: DotProps) {
  if (cx == null || cy == null || !payload?.sendGrade) return <g />;
  return (
    <g>
      <circle cx={cx} cy={cy} r={7.5} fill={SURFACE} />
      <circle cx={cx} cy={cy} r={5.5} fill={payload.sendFill} stroke="var(--grade-ring)" strokeWidth={1} />
    </g>
  );
}

/** A grade-coloured diamond: the flash marker. */
function FlashDot({ cx, cy, payload }: DotProps) {
  if (cx == null || cy == null || !payload?.flashGrade) return <g />;
  const d = (s: number) => `M${cx},${cy - s}L${cx + s},${cy}L${cx},${cy + s}L${cx - s},${cy}Z`;
  return (
    <g>
      <path d={d(7.5)} fill={SURFACE} />
      <path d={d(5)} fill={payload.flashFill} stroke="var(--grade-ring)" strokeWidth={1} />
    </g>
  );
}

function GradeTick({
  x,
  y,
  value,
  scale,
  colours,
}: {
  x: number;
  y: number;
  value: number;
  scale: Grade[];
  colours: (string | null)[];
}) {
  const grade = scale[value - 1];
  if (!grade) return <g />;
  const fill = gradeSwatch(grade, colours[value - 1]);
  return (
    <g transform={`translate(${x},${y})`}>
      {fill && <circle cx={-54} cy={0} r={4} fill={fill} stroke="var(--grade-ring)" strokeWidth={1} />}
      <text x={-46} y={0} dy="0.35em" fill={MUTED} fontSize={12}>
        {grade[0].toUpperCase() + grade.slice(1)}
      </text>
    </g>
  );
}

export function GradeChart({ climbing }: { climbing: Progression["climbing"] }) {
  const rows = gradeRows(climbing);
  const scale = climbing.grade_scale;
  const colours = scale.map((g) => climbing.grade_scale_detail?.find((d) => d.name === g)?.colour ?? null);
  const placed = rows.flatMap((r) => [r.send, r.flash]).filter((v): v is number => v !== null);
  // Places can fall between grades (another gym, V or Font): ticks stay whole grades.
  const lo = Math.max(1, Math.floor(Math.min(...placed)) - 1);
  const hi = Math.min(scale.length, Math.ceil(Math.max(...placed)) + 1);
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  return (
    <ChartBox className="h-56">
        <LineChart data={rows} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={LINE} strokeWidth={1} />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: LINE }}
            interval="preserveStartEnd"
            minTickGap={16}
            padding={{ left: 10, right: 10 }}
          />
          <YAxis
            type="number"
            domain={[lo - 0.4, hi + 0.4]}
            ticks={ticks}
            interval={0}
            tick={(p) => (
              <GradeTick
                x={Number(p.x)}
                y={Number(p.y)}
                value={Number(p.payload.value)}
                scale={scale}
                colours={colours}
              />
            )}
            tickLine={false}
            axisLine={false}
            width={76}
          />
          <Tooltip
            cursor={{ stroke: LINE, strokeWidth: 1 }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as GradeRow | undefined;
              if (!active || !row) return null;
              return (
                <TooltipCard
                  title={`Week of ${row.label}`}
                  rows={[
                    { key: <LineKey colour={CLIMB} />, name: "hardest send", value: row.sendGrade ?? "–" },
                    { key: <LineKey colour={MUTED} />, name: "hardest flash", value: row.flashGrade ?? "–" },
                  ]}
                />
              );
            }}
          />
          <Line
            dataKey="flash"
            name="Hardest flash"
            stroke={MUTED}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            connectNulls
            isAnimationActive={false}
            dot={(p) => <FlashDot key={`f-${p.index}`} cx={p.cx} cy={p.cy} payload={p.payload as GradeRow} />}
            activeDot={false}
          />
          <Line
            dataKey="send"
            name="Hardest send"
            stroke={CLIMB}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            connectNulls
            isAnimationActive={false}
            dot={(p) => <SendDot key={`s-${p.index}`} cx={p.cx} cy={p.cy} payload={p.payload as GradeRow} />}
            activeDot={false}
          />
        </LineChart>
    </ChartBox>
  );
}

/** Legend keys that mirror the marks. */
export function LegendSwatch({ kind, colour }: { kind: "bar" | "line" | "dot" | "diamond"; colour: string }) {
  if (kind === "bar") return <span aria-hidden="true" className="inline-block size-3 rounded-[3px]" style={{ background: colour }} />;
  return (
    <svg width="22" height="12" aria-hidden="true" className="shrink-0">
      <line x1="1" y1="6" x2="21" y2="6" stroke={colour} strokeWidth="2" strokeLinecap="round" />
      {kind === "dot" && <circle cx="11" cy="6" r="4" fill={colour} stroke={SURFACE} strokeWidth="2" />}
      {kind === "diamond" && <path d="M11,1.5L15.5,6L11,10.5L6.5,6Z" fill={colour} stroke={SURFACE} strokeWidth="1.5" />}
    </svg>
  );
}

export const SERIES = { RUN, CLIMB, MUTED };
