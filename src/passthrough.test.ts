import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_LEVEL, noDataRuleOf, passthroughRange, valueAtLevel } from './passthrough';
import { densityAt } from './thresholds';
import type { ValueRange } from './passthrough';
import type { Threshold } from './thresholds';

// Windy's preprocessor scales a value to 0…1 over the range, clamps it and stores it in 8 bits.
function storedLevel(range: ValueRange, value: number): number {
    const [bottom, top] = range;
    const scaled = Math.min(1, Math.max(0, (value - bottom) / (top - bottom)));
    return Math.round(scaled * MAX_LEVEL);
}

// Thresholds and values in thousandths, finer than any unit's precision. Spans near the smallest
// doubles can't be divided into levels at all.
function thousandths(max: number): fc.Arbitrary<number> {
    return fc.integer({ min: -max * 1000, max: max * 1000 }).map(units => units / 1000);
}

const thresholdsArbitrary = fc
    .uniqueArray(thousandths(1e5), { minLength: 1, maxLength: 16 })
    .map(froms => froms.map((from, i): Threshold => ({ from, density: (i + 1) / 64 })));

describe('passthroughRange', () => {
    it('keeps every value that is more than one level from all thresholds in its band', () => {
        fc.assert(
            fc.property(thresholdsArbitrary, thousandths(2e5), (thresholds, value) => {
                // given
                const range = passthroughRange({ thresholds, color: '#000000' });
                const levelSize = (range[1] - range[0]) / MAX_LEVEL;
                fc.pre(thresholds.every(({ from }) => Math.abs(value - from) > levelSize));

                // when
                const stored = valueAtLevel(range, storedLevel(range, value));

                // then
                expect(densityAt(thresholds, stored)).toBe(densityAt(thresholds, value));
            }),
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
