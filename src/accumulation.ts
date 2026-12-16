import type { Calendar } from '@windy/Calendar';

export const MIN_ACCUMULATION_HOURS = 1;
export const MAX_ACCUMULATION_HOURS = 14 * 24;
export const DEFAULT_ACCUMULATION_HOURS = 12;

const HOUR_MS = 60 * 60 * 1000;

// Windy loads accumulation tiles from the forecast step nearest to the selected time. The
// requested window has to fit from that step, which can be later than the selected time.
export function accumulationStart(
    { timestamps, refTimeTs, end }: Pick<Calendar, 'timestamps' | 'refTimeTs' | 'end'>,
    timestamp: number,
    durationHours: number,
): number | null {
    if (timestamp < refTimeTs || timestamp >= end || timestamps.length === 0) {
        return null;
    }
    const start = timestamps.reduce((nearest, step) =>
        Math.abs(step - timestamp) <= Math.abs(nearest - timestamp) ? step : nearest,
    );
    return start + durationHours * HOUR_MS <= end ? start : null;
}

export function accumulationDurationLabel(hours: number): string {
    return [
        { count: Math.floor(hours / 24), unit: 'day' },
        { count: hours % 24, unit: 'hour' },
    ]
        .filter(({ count }) => count > 0)
        .map(({ count, unit }) => `${count} ${unit}${count === 1 ? '' : 's'}`)
        .join(' ');
}

export function isAccumulationDuration(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= MIN_ACCUMULATION_HOURS &&
        value <= MAX_ACCUMULATION_HOURS
    );
}
