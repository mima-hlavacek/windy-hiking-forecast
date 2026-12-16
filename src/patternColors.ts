import { PrecomputedGradient } from '@windy/Color';
import { rgbHex } from './scaleColors';
import { sortedUniqueByFrom } from './thresholds';
import type { ColorGradient, RGBA } from '@windy/types';
import type { ColorStop, PatternSet } from './thresholds';

// Fine enough that neighbouring passthrough levels and legend pixels get their own colours.
const GRADIENT_STEPS = 1024;

// The pattern's colour at any value. Blended colours go through Windy's own gradient, so stops
// imported from a Windy colour scale blend exactly as the map's base layer does.
export function patternColorAt({
    colorStops,
    colorTransition,
}: PatternSet): (value: number) => string {
    const stops = sortedUniqueByFrom(colorStops);
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last || first.from === last.from) {
        const color = last?.color ?? '#000000';
        return () => color;
    }
    switch (colorTransition) {
        case 'blend': {
            const gradient: ColorGradient = stops.map(({ from, color }) => [from, rgba(color)]);
            const precomputed = new PrecomputedGradient(
                gradient,
                GRADIENT_STEPS,
                first.from,
                last.from,
            );
            return value => rgbHex(precomputed.RGBA(value));
        }
        case 'step':
            return value => steppedColor(stops, value);
    }
}

// Like a threshold, a stop applies to the values above it.
function steppedColor(stops: ReadonlyArray<ColorStop>, value: number): string {
    return (stops.filter(({ from }) => from < value).at(-1) ?? stops[0]).color;
}

function rgba(color: string): RGBA {
    const value = parseInt(color.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255, 255];
}
