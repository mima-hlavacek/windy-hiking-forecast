import { densityToCells, sortedUniqueByFrom, thresholdAt } from './thresholds';
import type { PatternSet } from './thresholds';
import type { ShaderDefine } from '@windy/d.ts.files/shaders.d';
import type { FullRenderParameters } from '@windy/interfaces.d';

// Windy's tile preprocessor decodes a layer the way the layer's own shader defines say (value
// channel, log scale, vector length, no-data mask, interpolation). With the `PASSTHROUGH` define
// it writes the decoded value, scaled from the params' `passthroughRange` to 0…1, into an 8-bit
// red channel, and whether the pixel has data into alpha.

// How a tile marks pixels without data: alpha 0 for PNG layers, a high blue byte otherwise.
export type NoDataRule = 'alpha' | 'blue';

// The base-unit values a passthrough tile's lowest and highest level stand for. Values outside
// clamp to them.
export type ValueRange = readonly [number, number];

// The highest level of a passthrough tile's 8-bit value channel.
export const MAX_LEVEL = 255;

// Windy's preprocessor falls back to these when a layer names none.
const DEFAULT_SHADER_DEFINES: ReadonlyArray<ShaderDefine> = ['BICUBIC'];

// Half the span around a lone threshold, relative to its value, or absolute at 0.
const LONE_THRESHOLD_SPREAD = 0.01;
const LONE_THRESHOLD_MIN_SPREAD = 0.001;

// Follows the layer's `PNG` shader define, as the preprocessor does. The layer's `PNGtransparency`
// flag can differ from it: waves tiles are PNGs with an alpha land mask without it.
export function noDataRuleOf(shaderDefines: ReadonlyArray<string>): NoDataRule {
    return shaderDefines.includes('PNG') ? 'alpha' : 'blue';
}

export function passthroughParams(
    params: FullRenderParameters,
    range: ValueRange,
): FullRenderParameters {
    const defines = params.shaderDefines?.length ? params.shaderDefines : DEFAULT_SHADER_DEFINES;
    return {
        ...params,
        shaderDefines: [...defines, 'PASSTHROUGH'],
        passthroughRange: [range[0], range[1]],
    };
}

// Windy's interpolator only leaves out pixels without data when the layer declares the way it
// marks them, which some layers don't (see noDataRuleOf). Declaring the preprocessor's rule makes
// the picker leave out the pixels the pattern leaves out.
export function pickerParams(
    params: FullRenderParameters,
    noData: NoDataRule,
): FullRenderParameters {
    return { ...params, PNGtransparency: noData === 'alpha', JPGtransparency: noData === 'blue' };
}

// A pattern only tells apart its bands and colours between its lowest and highest threshold or
// colour stop, so the 8-bit levels are spent there, with one level to spare at each end: a value
// below the lowest clamps to the level below it and one above the highest to the level above it,
// and both stay on their side. A single colour stop colours every value, wherever it sits.
export function passthroughRange(set: PatternSet): ValueRange {
    const colorStops = set.colorStops.length > 1 ? set.colorStops : [];
    const froms = sortedUniqueByFrom([...set.thresholds, ...colorStops]).map(({ from }) => from);
    const lowest = froms.at(0);
    const highest = froms.at(-1);
    if (lowest === undefined || highest === undefined) {
        return [0, 1];
    }
    const spread =
        lowest === highest
            ? Math.max(Math.abs(lowest) * LONE_THRESHOLD_SPREAD, LONE_THRESHOLD_MIN_SPREAD)
            : 0;
    const bottom = lowest - spread;
    const top = highest + spread;
    const margin = (top - bottom) / (MAX_LEVEL - 2);
    return [bottom - margin, top + margin];
}

// What the pattern shader draws at each level, 4 bytes per level: the colour's red, green and blue,
// and the density as the number of the Bayer matrix's 64 cells it draws. The shader reads it as a
// texture, so a pattern may have any number of thresholds and colour stops. `colorAt` is the
// pattern's colour, see patternColors.ts.
export function patternLookup(
    set: PatternSet,
    range: ValueRange,
    colorAt: (value: number) => string,
): Uint8Array {
    const levels = Array.from({ length: MAX_LEVEL + 1 }, (_, level) => level);
    return Uint8Array.from(
        levels.flatMap(level => {
            const value = valueAtLevel(range, level);
            const density = densityToCells(thresholdAt(set.thresholds, value)?.density ?? 0);
            return [...colorBytes(colorAt(value)), density];
        }),
    );
}

// The value a level stands for.
export function valueAtLevel(range: ValueRange, level: number): number {
    const [bottom, top] = range;
    return bottom + (level / MAX_LEVEL) * (top - bottom);
}

// '#rrggbb' → its red, green and blue bytes.
function colorBytes(color: string): number[] {
    const value = parseInt(color.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}
