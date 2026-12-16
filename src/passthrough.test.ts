import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_LEVEL, noDataRuleOf, passthroughRange, patternLookup } from './passthrough';
import { densityAt, densityToCells } from './thresholds';
import type { ValueRange } from './passthrough';
import type { ColorStop, Threshold } from './thresholds';

// Windy's preprocessor scales a value to 0…1 over the range, clamps it and stores it in 8 bits.
function storedLevel(range: ValueRange, value: number): number {
    const [bottom, top] = range;
    const scaled = Math.min(1, Math.max(0, (value - bottom) / (top - bottom)));
    return Math.round(scaled * MAX_LEVEL);
}

function rgbBytes(bytes: Uint8Array): string {
    const hex = Array.from(bytes.slice(0, 3), byte => byte.toString(16).padStart(2, '0'));
    return `#${hex.join('')}`;
}

// Thresholds and values in thousandths, finer than any unit's precision. Spans near the smallest
// doubles can't be divided into levels at all.
function thousandths(max: number): fc.Arbitrary<number> {
    return fc.integer({ min: -max * 1000, max: max * 1000 }).map(units => units / 1000);
}

const colorArbitrary = fc
    .integer({ min: 0, max: 0xffffff })
    .map(n => `#${n.toString(16).padStart(6, '0')}`);

const thresholdsArbitrary = fc
    .uniqueArray(thousandths(1e5), { minLength: 1, maxLength: 16 })
    .chain(froms =>
        fc.tuple(
            ...froms.map(from =>
                fc.record({
                    from: fc.constant(from),
                    density: fc.double({ min: 0, max: 1, noNaN: true }),
                }),
            ),
        ),
    )
    .map((thresholds): Threshold[] => thresholds);

const colorStopsArbitrary = fc.array(fc.record({ from: thousandths(1e5), color: colorArbitrary }), {
    minLength: 1,
    maxLength: 8,
});

// Colours that change only at the stops, so that a value's colour shows which stops it is between.
function steppedColorAt(stops: ReadonlyArray<ColorStop>): (value: number) => string {
    const sorted = [...stops].sort((a, b) => a.from - b.from);
    return value => (sorted.filter(({ from }) => from < value).at(-1) ?? sorted[0]).color;
}

describe('passthrough levels', () => {
    it('draw every value more than one level from all thresholds and colour stops with its band and colour', () => {
        fc.assert(
            fc.property(
                thresholdsArbitrary,
                colorStopsArbitrary,
                thousandths(2e5),
                (thresholds, colorStops, value) => {
                    // given
                    const set = { thresholds, colorStops, colorTransition: 'blend' as const };
                    const colorAt = steppedColorAt(colorStops);
                    const range = passthroughRange(set);
                    const levelSize = (range[1] - range[0]) / MAX_LEVEL;
                    const edges = [...thresholds, ...(colorStops.length > 1 ? colorStops : [])];
                    fc.pre(edges.every(({ from }) => Math.abs(value - from) > levelSize));

                    // when
                    const level = storedLevel(range, value);
                    const drawn = patternLookup(set, range, colorAt).slice(
                        level * 4,
                        level * 4 + 4,
                    );

                    // then
                    expect(drawn[3]).toBe(densityToCells(densityAt(thresholds, value)));
                    expect(rgbBytes(drawn)).toBe(colorAt(value));
                },
            ),
        );
    });
});

describe('noDataRuleOf', () => {
    it.each([
        { defines: ['PNG', 'BICUBIC'], rule: 'alpha' },
        { defines: ['USE_BLUE_CHANNEL', 'BICUBIC', 'PNG'], rule: 'alpha' },
        { defines: ['VECTOR_SIZE', 'BICUBIC'], rule: 'blue' },
        { defines: [], rule: 'blue' },
    ] as const)('masks $defines by $rule', ({ defines, rule }) => {
        // given
        const layerDefines = [...defines];

        // when
        const masked = noDataRuleOf(layerDefines);

        // then
        expect(masked).toBe(rule);
    });
});
