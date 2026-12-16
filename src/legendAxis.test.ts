import { describe, expect, it } from 'vitest';
import { legendPosition } from './legendAxis';

// A legend's spans: nothing below 10, then thresholds at 10 and 20, the last span reaching a
// colour stop at 40.
const spans = [
    { from: 10, to: 10 },
    { from: 10, to: 20 },
    { from: 20, to: 40 },
];

describe('legendPosition', () => {
    it.each([
        { value: 10, position: 1 / 3, where: 'a threshold at the start of its span' },
        { value: 15, position: 1 / 2, where: 'a colour stop halfway through a span' },
        { value: 20, position: 2 / 3, where: 'the next threshold at its own span' },
        { value: 30, position: 5 / 6, where: 'a colour stop in the last span' },
        { value: 40, position: 1, where: 'the last colour stop at the end' },
    ])('places $where', ({ value, position }) => {
        // when
        const placed = legendPosition(spans, value);

        // then
        expect(placed).toBeCloseTo(position);
    });

    it.each([
        { value: 5, where: 'below the first threshold' },
        { value: 50, where: 'beyond the last span' },
    ])('leaves out a value $where', ({ value }) => {
        // when
        const placed = legendPosition(spans, value);

        // then
        expect(placed).toBeNull();
    });
});
