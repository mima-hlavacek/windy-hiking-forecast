import { BAYER_8X8, isDithered } from './bayer';
import type { Metric } from '@windy/Metric';
import type { MetricItem } from '@windy/d.ts.files/Metric.d';

// A pixel whose value is > `from` gets this density; below every threshold there is no pattern. A
// lone threshold applies to every value, as a lone colour stop colours every value.
export type Threshold = { from: number /* base units */; density: number /* 0..1 */ };

// The pattern's colour at `from`.
export type ColorStop = { from: number /* base units */; color: string /* '#rrggbb' */ };

// Numeric patterns blend their colours between the stops, as Windy's colour scales do, and hold
// the end colours beyond them. Categorical ones colour each category whole: a value above a stop
// takes its colour, as with thresholds.
export type ColorTransition = 'blend' | 'step';

// One dither pattern: where it is drawn how densely, and in which colours. The two combine per
// value, so a single colour stop colours every value.
export type PatternSet = {
    thresholds: Threshold[];
    colorStops: ColorStop[];
    colorTransition: ColorTransition;
};

// A row of a pattern's settings, which applies from its value on.
type ValueRow = { from: number };

// Forward and reverse conversion between base units and one display unit.
export interface UnitConversion {
    forward: (base: number) => number;
    back?: (display: number) => number;
    precision: number;
}

// Enough for every stop of Windy's colour scales next to a legend's lines, while the editor stays
// usable and the 256 passthrough levels can still tell the bands apart.
export const MAX_THRESHOLDS = 64;

export const DEFAULT_COLOR = '#ffffff';

export const DEFAULT_RAIN_COLOR = '#000000';

// Cloud cover in %.
export const CLOUD_THRESHOLDS: ReadonlyArray<Threshold> = [
    { from: 10, density: 1 / 64 },
    { from: 59, density: 2 / 64 },
    { from: 89, density: 3 / 64 },
];

// Rain in mm.
export const RAIN_THRESHOLDS: ReadonlyArray<Threshold> = [
    { from: 0.5, density: 10 / 64 },
    { from: 2, density: 15 / 64 },
    { from: 5, density: 20 / 64 },
    { from: 10, density: 25 / 64 },
    { from: 20, density: 30 / 64 },
];

// A forward conversion without a reverse table must equal k·x at these points. 0.37 and 1000
// reject integer step functions such as Beaufort, which look linear at 0, 1 and 2.
const LINEARITY_PROBES: ReadonlyArray<number> = [2, 0.37, 1000];

const RELATIVE_TOLERANCE = 1e-9;

// The threshold applying to `value`: the last one below it, or the lone one.
export function thresholdAt(
    thresholds: ReadonlyArray<Threshold>,
    value: number,
): Threshold | undefined {
    const sorted = sortedUniqueByFrom(thresholds);
    return sorted.length === 1 ? sorted[0] : sorted.filter(({ from }) => from < value).at(-1);
}

export function densityAt(thresholds: ReadonlyArray<Threshold>, value: number): number {
    return thresholdAt(thresholds, value)?.density ?? 0;
}

// Each legend step adds one of the Bayer matrix's 64 cells.
export function legendThresholds(lineValues: ReadonlyArray<number>): Threshold[] {
    return lineValues.map((from, index) => ({
        from,
        density: cellsToDensity(index),
    }));
}

// Unlike a legend's lowest line, the lowest category already means "present", so it is visible.
export function categoryThresholds(bounds: ReadonlyArray<number>): Threshold[] {
    return bounds.map((from, index) => ({
        from,
        density: cellsToDensity(index + 1),
    }));
}

export function unitConversion(metric: Metric, unit: MetricItem = metric.metric): UnitConversion {
    const conversion = metric.conv[unit];
    if (!conversion) {
        throw new Error(`Metric ${metric.ident} has no unit ${unit}`);
    }
    return {
        forward: conversion.conversion,
        back: metric.backConv?.[unit]?.conversion,
        precision: conversion.precision,
    };
}

// Whether toBase can undo the conversion: through a reverse table, or by dividing by k when the
// forward conversion is exactly k·x.
export function isInvertible(conversion: UnitConversion): boolean {
    if (conversion.back) {
        return true;
    }
    const { forward } = conversion;
    const k = forward(1);
    return (
        forward(0) === 0 && k !== 0 && LINEARITY_PROBES.every(x => approxEqual(forward(x), x * k))
    );
}

export function metricIsInvertible(metric: Metric): boolean {
    return metric.listMetrics().every(unit => isInvertible(unitConversion(metric, unit)));
}

// Metric.convertNumber(…, back) isn't used: its result is too coarse for a threshold (whole m/s
// for wind), and units without a reverse table need the division by k.
export function toBase(conversion: UnitConversion, display: number): number {
    return conversion.back ? conversion.back(display) : display / conversion.forward(1);
}

// Reverse tables aren't exact inverses everywhere: Beaufort's maps force n to where force n + 1
// starts (so 11 and 12 both convert back to 32.6 m/s), and rain inches convert forward with
// ×0.0394 but back with ×25.4. Showing the lower neighbour whenever it converts back to `base`
// makes a typed value read back unchanged, and "above 11" is what 32.6 m/s means under the strict
// > comparison.
export function toDisplay(conversion: UnitConversion, base: number): number {
    const { forward, back, precision } = conversion;
    const shown = roundToPrecision(forward(base), precision);
    if (!back) {
        return shown;
    }
    const lower = roundToPrecision(shown - unitStep(conversion), precision);
    return approxEqual(back(lower), base) ? lower : shown;
}

// Rounds to a unit's `precision`, so values match the ones Windy shows. Precision can be negative
// (hundreds of metres for altitude).
export function roundToPrecision(value: number, precision: number): number {
    const factor = 10 ** precision;
    return Math.round(value * factor) / factor;
}

export function unitStep(conversion: UnitConversion): number {
    return 10 ** -conversion.precision;
}

// In its 'rules' mode Windy labels clouds with aviation codes, but the values are percentages.
export function unitSuffix(metric: Metric): string {
    if (metric.ident === 'clouds' && metric.metric === 'rules') {
        return '%';
    }
    return metric.conv[metric.metric]?.label ?? metric.metric;
}

// Rows that would display the same value as the edited row collapse into it, so no two rows
// read the same.
export function withRowValue<T extends ValueRow>(
    rows: ReadonlyArray<T>,
    index: number,
    display: number,
    conversion: UnitConversion,
): T[] {
    const edited = { ...rows[index], from: toBase(conversion, display) };
    const shown = toDisplay(conversion, edited.from);
    const others = rows.filter(
        (row, i) => i !== index && toDisplay(conversion, row.from) !== shown,
    );
    return sortedUniqueByFrom([...others, edited]);
}

// The new row copies the last one and continues its step in display units, so it lands on a value
// the user could have typed; an empty list starts with `first`. Nothing is added where the unit
// has no higher value to offer: Beaufort's reverse table ends at 32.6 m/s, which already reads
// "above 11".
export function withAddedRow<T extends ValueRow>(
    rows: ReadonlyArray<T>,
    conversion: UnitConversion,
    first: T,
): T[] {
    const sorted = sortedUniqueByFrom(rows);
    const last = sorted.at(-1);
    if (!last) {
        return [{ ...first }];
    }
    if (sorted.length >= MAX_THRESHOLDS) {
        return sorted;
    }
    const previous = sorted.at(-2);
    const lastShown = toDisplay(conversion, last.from);
    const difference = previous ? lastShown - toDisplay(conversion, previous.from) : 0;
    const next = roundToPrecision(
        lastShown + (difference > 0 ? difference : unitStep(conversion)),
        conversion.precision,
    );
    const from = toBase(conversion, next);
    return toDisplay(conversion, from) > lastShown ? [...sorted, { ...last, from }] : sorted;
}

export function withoutRow<T extends ValueRow>(rows: ReadonlyArray<T>, index: number): T[] {
    return sortedUniqueByFrom(rows.filter((_, i) => i !== index));
}

export function withDensity(
    thresholds: ReadonlyArray<Threshold>,
    index: number,
    density: number,
): Threshold[] {
    const edited = thresholds.map((threshold, i) =>
        i === index ? { ...threshold, density } : threshold,
    );
    return sortedUniqueByFrom(edited);
}

export function withStopColor(
    stops: ReadonlyArray<ColorStop>,
    index: number,
    color: string,
): ColorStop[] {
    return stops.map((stop, i) => (i === index ? { ...stop, color } : stop));
}

// Densities are edited as the number of the Bayer matrix's 64 cells they draw, so that each value
// is a different pattern and each of its 65 patterns has a value.
export function cellsToDensity(cells: number): number {
    return Math.min(BAYER_8X8.length, Math.max(0, Math.round(cells))) / BAYER_8X8.length;
}

// Counted with the drawing rule, so that a stored density that isn't a whole number of cells shows
// the cells it really draws.
export function densityToCells(density: number): number {
    return BAYER_8X8.filter(bayer => isDithered(bayer, density)).length;
}

// Ascending, and of rows with equal `from` only the last one is kept: they would apply to exactly
// the same values, and the last one is the most recently edited or added.
export function sortedUniqueByFrom<T extends ValueRow>(rows: ReadonlyArray<T>): T[] {
    const sorted = [...rows].sort((a, b) => a.from - b.from);
    return sorted.filter((row, i) => sorted[i + 1]?.from !== row.from);
}

function approxEqual(a: number, b: number): boolean {
    return Math.abs(a - b) <= RELATIVE_TOLERANCE * Math.max(Math.abs(a), Math.abs(b));
}
