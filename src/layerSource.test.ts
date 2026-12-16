import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { accumulationStart } from './accumulation';
import { coversTime, effectiveLevel, forecastTime, modelOptions, sameSource } from './layerSource';
import type { LevelId, ProductId } from './layerSource';

const HOUR = 3600 * 1000;

// Hours after a reference time, as timestamps.
function hours(...offsets: number[]): number[] {
    return offsets.map(offset => offset * HOUR);
}

function every(step: number, from: number, to: number): number[] {
    return hours(...Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step));
}

// Ascending, distinct forecast steps.
const steps = fc
    .uniqueArray(fc.integer({ min: -1e12, max: 1e12 }), { minLength: 1, maxLength: 40 })
    .map(values => [...values].sort((a, b) => a - b));

const LEVELS: ReadonlyArray<LevelId> = ['surface', '100m', '950h', '850h', '500h', '300h', '10h'];

describe('accumulation windows', () => {
    const calendar = { refTimeTs: 0, end: 342 * HOUR, timestamps: every(3, 0, 342) };

    it.each([
        { at: 1.5, duration: 1, start: 3 },
        { at: 6, duration: 336, start: 6 },
        { at: 7.5, duration: 336, start: null },
        { at: 341, duration: 1, start: null },
        { at: -1, duration: 1, start: null },
    ])('resolves a $duration-hour window at hour $at', ({ at, duration, start }) => {
        const result = accumulationStart(calendar, at * HOUR, duration);

        expect(result).toBe(start === null ? null : start * HOUR);
    });

    it('distinguishes the same model and level with different durations', () => {
        const source = { product: 'gfs', level: 'surface', accumulationHours: 1 } as const;

        expect(sameSource(source, { ...source, accumulationHours: 24 })).toBe(false);
        expect(sameSource(source, { ...source })).toBe(true);
    });
});

describe('coversTime', () => {
    // A 00Z run's steps 03Z…48Z, every 3 hours.
    const ecmwf = every(3, 3, 48);

    it('covers every time between the first and the last step', () => {
        expect(coversTime(ecmwf, 3 * HOUR, null)).toBe(true);
        expect(coversTime(ecmwf, 10 * HOUR, null)).toBe(true);
        expect(coversTime(ecmwf, 48 * HOUR, null)).toBe(true);
        fc.assert(
            fc.property(steps, fc.double({ min: 0, max: 1, noNaN: true }), (own, at) => {
                const timestamp = own[0] + at * (own[own.length - 1] - own[0]);
                expect(coversTime(own, timestamp, null)).toBe(true);
            }),
        );
    });

    it('covers half a step interval beyond either end', () => {
        const varying = hours(3, 6, 12, 18);
        expect(coversTime(varying, 1.5 * HOUR, null)).toBe(true);
        expect(coversTime(varying, 1.4 * HOUR, null)).toBe(false);
        expect(coversTime(varying, 21 * HOUR, null)).toBe(true);
        expect(coversTime(varying, 21.1 * HOUR, null)).toBe(false);
    });

    it('covers a single step only at that step without a base product', () => {
        expect(coversTime(hours(6), 6 * HOUR, null)).toBe(true);
        expect(coversTime(hours(6), 6.1 * HOUR, null)).toBe(false);
        expect(coversTime([], 6 * HOUR, hours(6))).toBe(false);
    });

    it('covers a time as far from its steps as the base product shows', () => {
        // The base is drawn at local midnight, three hours before its first step.
        const midnight = -2 * HOUR;
        const cams = every(1, 0, 96);
        expect(coversTime(cams, midnight, ecmwf)).toBe(true);
        expect(coversTime(ecmwf, midnight, ecmwf)).toBe(true);
        expect(coversTime(ecmwf, midnight, null)).toBe(false);
        expect(coversTime(ecmwf, midnight, [])).toBe(false);
        fc.assert(
            fc.property(steps, fc.integer({ min: -2e12, max: 2e12 }), (own, timestamp) => {
                expect(coversTime(own, timestamp, own)).toBe(true);
            }),
        );
    });

    it('does not cover a time hours before a later run starts', () => {
        // A 12Z run's first step is 15Z, while the base's 00Z run shows 09Z itself.
        const gfs = every(3, 15, 48);
        expect(coversTime(gfs, 9 * HOUR, ecmwf)).toBe(false);
        expect(coversTime(gfs, 9 * HOUR, null)).toBe(false);
        expect(coversTime(gfs, 13.5 * HOUR, ecmwf)).toBe(true);
    });

    it('does not cover a time past the end of a regional model', () => {
        const iconD2 = every(3, 15, 60);
        const timestamp = 72 * HOUR;
        expect(coversTime(iconD2, timestamp, ecmwf.concat(every(6, 54, 360)))).toBe(false);
        expect(coversTime(iconD2, timestamp, null)).toBe(false);
    });
});

describe('forecastTime', () => {
    const hourly = every(1, 1, 90);
    const threeHourly = every(3, 93, 144);
    const ecmwf = [...hourly, ...threeHourly, ...every(6, 150, 360)];

    it.each([
        ['between hourly steps', 12 + 10 / 60, 13],
        ['at an hourly step', 13, 13],
        ['between three-hourly steps', 100, 102],
        ['just after a three-hourly step', 99.01, 102],
        ['between six-hourly steps', 152, 156],
        ['within an interval before the first step', 0.5, 1],
    ])('over radar, shows a period %s by the step ending it', (_, at, step) => {
        expect(forecastTime(ecmwf, at * HOUR, null, 'periodEnd')).toBe(step * HOUR);
    });

    it.each([
        ['after the last step', 360.5],
        ['more than an interval before the first step', -0.5],
    ])('over radar, has no period %s', (_, at) => {
        expect(forecastTime(ecmwf, at * HOUR, null, 'periodEnd')).toBeNull();
    });

    it('over radar, shows the first step at or after the time, within one step interval', () => {
        fc.assert(
            fc.property(steps, fc.integer({ min: -2e12, max: 2e12 }), (own, timestamp) => {
                const time = forecastTime(own, timestamp, null, 'periodEnd');
                const index = own.findIndex(step => step >= timestamp);
                fc.pre(time !== null);
                expect(time).toBe(own[index]);
                const interval = index > 0 ? own[index] - own[index - 1] : (own[1] ?? 0) - own[0];
                expect(time === timestamp || time - timestamp < interval).toBe(true);
            }),
        );
    });

    it('over radar, shows every step at its own time, and every time between steps', () => {
        fc.assert(
            fc.property(steps, fc.nat(), fc.double({ min: 0, max: 1, noNaN: true }), (own, i, at) => {
                const index = i % own.length;
                expect(forecastTime(own, own[index], null, 'periodEnd')).toBe(own[index]);
                const timestamp = own[0] + at * (own[own.length - 1] - own[0]);
                expect(forecastTime(own, timestamp, null, 'periodEnd')).not.toBeNull();
            }),
        );
    });

    it("over a forecast base, keeps the time, for Windy to pick the base's step", () => {
        fc.assert(
            fc.property(steps, fc.integer({ min: -2e12, max: 2e12 }), (own, timestamp) => {
                expect(forecastTime(own, timestamp, own, 'periodEnd')).toBe(timestamp);
                expect(forecastTime(own, timestamp, own, 'instant')).toBe(timestamp);
            }),
        );
    });

    it('over radar, keeps the time of instant values where the product covers it', () => {
        expect(forecastTime(ecmwf, (12 + 10 / 60) * HOUR, null, 'instant')).toBe(
            (12 + 10 / 60) * HOUR,
        );
        expect(forecastTime(ecmwf, 361 * HOUR, null, 'instant')).toBe(361 * HOUR);
        expect(forecastTime(ecmwf, 364 * HOUR, null, 'instant')).toBeNull();
    });

    // Seven days, each starting at its 00:00 UTC step.
    const days = every(24, 0, 144);

    it.each([
        ['at the start of a day', 24, 24],
        ['in the afternoon of a day', 24 + 15, 24],
        ['just before a day ends', 47.99, 24],
        ['on the last day', 150, 144],
        ['before the first day', -0.5, null],
        ['after the last day', 168, null],
    ])('over any base, shows the day containing a time %s by its step', (_, at, step) => {
        // given
        const timestamp = at * HOUR;

        // when
        const overRadar = forecastTime(days, timestamp, null, 'periodStart');
        const overForecast = forecastTime(days, timestamp, ecmwf, 'periodStart');

        // then
        const expected = step === null ? null : step * HOUR;
        expect(overRadar).toBe(expected);
        expect(overForecast).toBe(expected);
    });

    it('shows a period starting at a step by the last step at or before the time', () => {
        fc.assert(
            fc.property(steps, fc.integer({ min: -2e12, max: 2e12 }), (own, timestamp) => {
                // given
                const stepsUpToTime = own.filter(step => step <= timestamp);

                // when
                const time = forecastTime(own, timestamp, null, 'periodStart');

                // then
                fc.pre(time !== null);
                expect(time).toBe(stepsUpToTime.at(-1));
            }),
        );
    });

    it('shows the latest step of a timeless layer at any time, or none without steps', () => {
        fc.assert(
            fc.property(
                fc.oneof(steps, fc.constant([])),
                fc.integer({ min: -2e12, max: 2e12 }),
                (own, timestamp) => {
                    // given
                    const latest = own.at(-1) ?? null;

                    // when
                    const time = forecastTime(own, timestamp, own, 'timeless');

                    // then
                    expect(time).toBe(latest);
                },
            ),
        );
    });
});

describe('effectiveLevel', () => {
    const ecmwfLevels: ReadonlyArray<LevelId> = ['surface', '950h', '850h', '500h'];

    it('keeps the requested level when the overlay has levels and the model offers it', () => {
        expect(effectiveLevel(ecmwfLevels, '850h', true)).toBe('850h');
    });

    it("falls back to the model's first level", () => {
        expect(effectiveLevel(ecmwfLevels, '100m', true)).toBe('surface');
        expect(effectiveLevel(ecmwfLevels, '850h', false)).toBe('surface');
        expect(effectiveLevel([], '850h', true)).toBe('surface');
    });

    it('always gives an available level, or the surface', () => {
        const level = fc.constantFrom(...LEVELS);
        fc.assert(
            fc.property(fc.array(level), level, fc.boolean(), (available, requested, hasMore) => {
                const chosen = effectiveLevel(available, requested, hasMore);
                expect([...available, 'surface']).toContain(chosen);
                if (hasMore && available.includes(requested)) {
                    expect(chosen).toBe(requested);
                }
            }),
        );
    });
});

describe('modelOptions', () => {
    const names: Partial<Record<ProductId, string>> = {
        ecmwf: 'ECMWF 9km',
        gfs: 'GFS 22km',
        icon: 'ICON 13km',
        iconD2: 'ICON-D2 2km',
        iconEu: 'ICON-EU 7km',
        ukv: 'UKV 2km',
    };
    const label = (product: ProductId) => names[product] ?? product;
    const products = Object.keys(names) as ProductId[];
    const providers: ReadonlyArray<ProductId> = ['iconEu', 'gfs', 'ecmwf', 'iconD2', 'icon'];

    it('lists the visible providers by name', () => {
        const visible: ReadonlyArray<ProductId> = ['iconEu', 'gfs', 'ecmwf', 'ukv', 'radar'];
        expect(modelOptions(providers, visible, 'ecmwf', label)).toEqual([
            'ecmwf',
            'gfs',
            'iconEu',
        ]);
    });

    it('keeps the selected model when it is out of view', () => {
        expect(modelOptions(providers, ['gfs'], 'iconD2', label)).toEqual(['gfs', 'iconD2']);
    });

    it('offers exactly the providers in view or selected, sorted by name', () => {
        const subset = fc.subarray(products);
        fc.assert(
            fc.property(
                subset,
                subset,
                fc.constantFrom(...products),
                (given, visible, selected) => {
                    const offered = modelOptions(given, visible, selected, label);
                    const expected = given.filter(p => visible.includes(p) || p === selected);
                    expect([...offered].sort()).toEqual([...expected].sort());
                    const offeredNames = offered.map(label);
                    expect(offeredNames).toEqual(
                        [...offeredNames].sort((a, b) => a.localeCompare(b)),
                    );
                },
            ),
        );
    });
});
