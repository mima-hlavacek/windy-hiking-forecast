import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BAYER_8X8, fillRank, isDithered } from './bayer';

function drawnCells(density: number, fillsFromTop: boolean): number[] {
    return BAYER_8X8.flatMap((bayer, cell) =>
        isDithered(fillRank(bayer, fillsFromTop), density) ? [cell] : [],
    );
}

describe('fillRank', () => {
    it('keeps neighbouring layers apart while their densities fit into the 64 cells together', () => {
        const cells = fc.integer({ min: 0, max: 64 });
        fc.assert(
            fc.property(cells, cells, (lower, upper) => {
                fc.pre(lower + upper <= 64);

                // when
                const fromBottom = drawnCells(lower / 64, false);
                const fromTop = drawnCells(upper / 64, true);

                // then
                expect(fromBottom).toHaveLength(lower);
                expect(fromTop).toHaveLength(upper);
                expect(fromBottom.filter(cell => fromTop.includes(cell))).toEqual([]);
            }),
        );
    });
});
