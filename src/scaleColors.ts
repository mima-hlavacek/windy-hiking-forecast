import { MAX_THRESHOLDS, sortedUniqueByFrom } from './thresholds';
import type { Color } from '@windy/Color';
import type { RGBA } from '@windy/types';
import type { ColorStop } from './thresholds';

// A colour scale as the import reads it: its stops, and its colour at any value, blended between
// the stops the way the map draws it.
export interface ColorScale {
    stops(): ColorStop[];
    colorAt(value: number): string;
}

// Windy's scale for a layer, the user's custom one if they made one. It is read when the import
// runs, so a scale edited since the plugin opened is imported as it is now. Its colours come from
// Windy's own blending, which mixes stops in a luma–chroma space rather than in RGB.
export function windyColorScale(color: Color): ColorScale {
    return {
        stops: () =>
            color.getColorGradient().map(([from, rgba]) => ({ from, color: rgbHex(rgba) })),
        colorAt: value => rgbHex(color.RGBA(value)),
    };
}

// The scale's own stops, so that blending them reproduces it.
export function scaleColorStops(scale: ColorScale): ColorStop[] {
    return sortedUniqueByFrom(scale.stops()).slice(0, MAX_THRESHOLDS);
}

// A category takes the scale's colour midway through its values, clear of the blends at its
// edges. The last category's values end where the scale does.
export function categoryScaleColors(bounds: ReadonlyArray<number>, scale: ColorScale): string[] {
    const scaleEnd = Math.max(...scale.stops().map(({ from }) => from));
    return bounds.map((bound, i) => {
        const end = bounds[i + 1] ?? Math.max(scaleEnd, bound);
        return scale.colorAt((bound + end) / 2);
    });
}

export function rgbHex([red, green, blue]: RGBA): string {
    const hex = [red, green, blue].map(channel =>
        Math.min(255, Math.max(0, Math.round(channel)))
            .toString(16)
            .padStart(2, '0'),
    );
    return `#${hex.join('')}`;
}
