import { describe, expect, it } from 'vitest';
import { categoryScaleColors } from './scaleColors';
import type { ColorScale } from './scaleColors';

// Distinct colours for distinct values, so a colour shows the value it was taken at.
function colorOf(value: number): string {
    const hash = Math.abs(Math.round(value * 1000)) % 0x1000000;
    return `#${hash.toString(16).padStart(6, '0')}`;
}

function scaleOf(stops: number[]): ColorScale {
    return { stops: () => stops.map(from => ({ from, color: colorOf(from) })), colorAt: colorOf };
}

describe('categoryScaleColors', () => {
    it.each([
        { bounds: [0, 2, 5], stops: [0, 10], sampled: [1, 3.5, 7.5] },
        { bounds: [0, 2, 5], stops: [0, 4], sampled: [1, 3.5, 5] },
        { bounds: [10], stops: [0, 20], sampled: [15] },
    ])('colours $bounds midway through each category', ({ bounds, stops, sampled }) => {
        // given
        const scale = scaleOf(stops);

        // when
        const colors = categoryScaleColors(bounds, scale);

        // then
        expect(colors).toEqual(sampled.map(colorOf));
    });
});
