import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    parseSettings,
    resolvePattern,
    startupLayers,
    withAddedLayer,
    withLayer,
} from './settings';
import {
    CLOUD_THRESHOLDS,
    MAX_THRESHOLDS,
    RAIN_THRESHOLDS,
    categoryThresholds,
    legendThresholds,
} from './thresholds';
import type { Metric } from '@windy/Metric';
import type { LevelId } from './layerSource';
import type { EntryLookup, StoredSettings } from './settings';

type Entry = NonNullable<ReturnType<EntryLookup>>;

const temp: Entry = {
    defaults: { thresholds: legendThresholds([252, 262, 272]), color: '#ffffff' },
    source: { metric: {} as Metric },
    providers: ['ecmwf', 'gfs', 'icon', 'iconD2'],
};
const uvindex: Entry = {
    defaults: { thresholds: categoryThresholds([0, 2, 5, 7, 10]), color: '#ffffff' },
    source: { categories: [0, 2, 5, 7, 10].map(bound => ({ bound, key: 'SFC' })) },
    providers: ['cams'],
};
const catalogue = new Map<string, Entry>([
    ['temp', temp],
    ['uvindex', uvindex],
    ['clouds', { ...temp, defaults: { thresholds: [...CLOUD_THRESHOLDS], color: '#ffffff' } }],
    ['rain', { ...temp, defaults: { thresholds: [...RAIN_THRESHOLDS], color: '#000000' } }],
]);
const LEVELS: ReadonlyArray<LevelId> = ['surface', '100m', '975h', '850h', '500h', '10h'];

const defaults: StoredSettings = {
    version: 2,
    stack: ['rain', 'clouds'],
    idToLayer: { rain: { overlay: 'rain' }, clouds: { overlay: 'clouds' } },
    rememberStack: true,
    rememberBaseLayer: true,
};

function parse(raw: unknown): StoredSettings {
    return parseSettings(
        raw,
        overlay => catalogue.get(overlay),
        LEVELS,
        overlay => catalogue.has(overlay) || overlay === 'radar',
    );
}

function withStoredLayer(id: string, value: unknown): StoredSettings {
    return parse({ ...defaults, stack: [id], idToLayer: { ...defaults.idToLayer, [id]: value } });
}

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('stored layer stacks', () => {
    it('uses the rain and cloud cover defaults for missing or unrecognised settings', () => {
        expect(parse(null)).toEqual(defaults);
        expect(console.warn).not.toHaveBeenCalled();

        fc.assert(
            fc.property(fc.anything(), raw => {
                const settings = parse(raw);
                expect(settings.version).toBe(2);
                expect(
                    settings.stack.every(id => catalogue.has(settings.idToLayer[id].overlay)),
                ).toBe(true);
            }),
        );
    });

    it('retains a deliberately empty stack and restores the default combination when remembering is off', () => {
        const empty = parse({ ...defaults, stack: [] });
        expect(startupLayers(empty).stack).toEqual([]);
        expect(startupLayers({ ...empty, rememberStack: false }).stack).toEqual(defaults.stack);
    });

    it('keeps known entries in order when records disappear or are duplicated', () => {
        const settings = parse({ ...defaults, stack: ['clouds', 'stale', 'rain', 'clouds'] });
        expect(settings.stack).toEqual(['clouds', 'rain']);
        expect(parse({ ...defaults, stack: ['stale'] }).stack).toEqual(defaults.stack);
    });

    it('keeps valid edits beside invalid colour, thresholds or source fields', () => {
        const thresholds = [{ from: 280, density: 0.5 }];
        const settings = withStoredLayer('temp', {
            overlay: 'temp',
            pattern: { color: 'red', thresholds, densities: [0.1] },
            source: { product: 'cams', level: 'surface' },
        });

        expect(settings.idToLayer.temp).toEqual({ overlay: 'temp', pattern: { thresholds } });
        expect(console.warn).toHaveBeenCalledWith(
            expect.stringContaining('idToLayer.temp.pattern.color'),
            'red',
        );
    });

    it.each([
        { thresholds: [] },
        { thresholds: 'many' },
        { thresholds: [{ from: null, density: 0.1 }] },
        { thresholds: [{ from: 1, density: 1.5 }] },
        { thresholds: [{ from: 1 }] },
        {
            thresholds: Array.from({ length: MAX_THRESHOLDS + 1 }, (_, from) => ({
                from,
                density: 0,
            })),
        },
    ])('rejects invalid scalar thresholds %#', ({ thresholds }) => {
        const settings = withStoredLayer('temp', { overlay: 'temp', pattern: { thresholds } });
        expect(settings.idToLayer.temp).toEqual({ overlay: 'temp' });
    });

    it.each([
        { densities: [0, 0.25, 0.5, 0.75, 1], valid: true },
        { densities: [0.1, 0.2], valid: false },
        { densities: [0.1, 0.2, 0.3, 0.4, 1.1], valid: false },
        { densities: [0.1, 0.2, 0.3, 0.4, '0.5'], valid: false },
    ])('validates category densities $densities', ({ densities, valid }) => {
        const settings = withStoredLayer('uvindex', { overlay: 'uvindex', pattern: { densities } });
        expect(settings.idToLayer.uvindex.pattern?.densities).toEqual(
            valid ? densities : undefined,
        );
    });

    it.each([
        { color: '#ABCdef', valid: true },
        { color: '#abc', valid: false },
        { color: 'white', valid: false },
        { color: '#1234567', valid: false },
    ])('validates colour $color', ({ color, valid }) => {
        const settings = withStoredLayer('temp', { overlay: 'temp', pattern: { color } });
        expect(settings.idToLayer.temp.pattern?.color).toBe(valid ? color : undefined);
    });

    it.each([
        { source: { product: 'gfs', level: '850h' }, valid: true },
        { source: { product: 'cams', level: 'surface' }, valid: false },
        { source: { product: 'gfs', level: 'unknown' }, valid: false },
        { source: { product: 'gfs' }, valid: false },
        { source: 'gfs', valid: false },
    ])('validates the selected model and level %#', ({ source, valid }) => {
        const settings = withStoredLayer('temp', { overlay: 'temp', source });
        expect(settings.idToLayer.temp.source).toEqual(valid ? source : undefined);
    });

    it('preserves independent edits and priority for copies of the same field on reload', () => {
        const color = fc
            .integer({ min: 0, max: 0xffffff })
            .map(n => `#${n.toString(16).padStart(6, '0')}`);
        const density = fc.double({ min: 0, max: 1, noNaN: true }).map(value => value + 0);
        const threshold = fc.record({ from: fc.integer(), density });
        const pattern = fc.record({
            color,
            thresholds: fc.array(threshold, { minLength: 1, maxLength: MAX_THRESHOLDS }),
        });
        const source = fc.record({
            product: fc.constantFrom(...temp.providers),
            level: fc.constantFrom(...LEVELS),
        });
        fc.assert(
            fc.property(
                pattern,
                pattern,
                source,
                source,
                (firstPattern, secondPattern, firstSource, secondSource) => {
                    const twoCopies = withAddedLayer(withAddedLayer(defaults, 'temp'), 'temp');
                    const edited = withLayer(
                        withLayer(twoCopies, 'temp', {
                            pattern: firstPattern,
                            source: firstSource,
                        }),
                        'temp-2',
                        { pattern: secondPattern, source: secondSource },
                    );
                    const reordered = {
                        ...edited,
                        stack: ['temp-2', ...edited.stack.slice(0, -1)],
                    };

                    expect(parse(JSON.parse(JSON.stringify(reordered)))).toEqual(reordered);
                },
            ),
        );
        expect(console.warn).not.toHaveBeenCalled();
    });

    it('reuses an inactive entry and resets its thresholds independently of the model', () => {
        const source = { product: 'gfs', level: 'surface' } as const;
        const edited = withLayer(defaults, 'clouds', { source, pattern: { color: '#111111' } });
        const removed = { ...edited, stack: ['rain'] };

        const returned = withAddedLayer(removed, 'clouds');
        const reset = withLayer(returned, 'clouds', { pattern: undefined });

        expect(returned).toEqual(edited);
        expect(reset.idToLayer.clouds).toEqual({ overlay: 'clouds', source });
    });
});

describe('startup preferences', () => {
    it.each([
        [true, true, ['temp'], 'radar'],
        [true, false, ['temp'], undefined],
        [false, true, ['rain', 'clouds'], 'radar'],
        [false, false, ['rain', 'clouds'], undefined],
    ] as const)(
        'restores the stack and base overlay independently (%s, %s)',
        (rememberStack, rememberBaseLayer, stack, baseOverlay) => {
            const settings = parse({
                ...defaults,
                stack: ['temp'],
                idToLayer: { ...defaults.idToLayer, temp: { overlay: 'temp' } },
                baseOverlay: 'radar',
                rememberStack,
                rememberBaseLayer,
            });
            expect(startupLayers(settings)).toEqual({ stack, baseOverlay });
        },
    );

    it.each(['removed-layer', 42, null])('ignores an invalid base overlay %s', baseOverlay => {
        expect(parse({ ...defaults, baseOverlay }).baseOverlay).toBeUndefined();
    });

    it.each(['rememberStack', 'rememberBaseLayer'] as const)(
        'defaults an invalid %s without discarding the other preference',
        key => {
            const settings = parse({
                ...defaults,
                rememberStack: false,
                rememberBaseLayer: false,
                [key]: 'false',
            });
            expect(settings[key]).toBe(true);
            expect(settings[key === 'rememberStack' ? 'rememberBaseLayer' : 'rememberStack']).toBe(
                false,
            );
        },
    );
});

describe('pattern resolution', () => {
    it('keeps a fresh copy of the default thresholds for a colour-only override', () => {
        const pattern = resolvePattern(temp, { color: '#ff0000' });
        expect(pattern).toEqual({ ...temp.defaults, color: '#ff0000' });
        expect(pattern.thresholds[0]).not.toBe(temp.defaults.thresholds[0]);
    });

    it('sorts thresholds and keeps the last one for each value', () => {
        const thresholds = [
            { from: 300, density: 0.2 },
            { from: 260, density: 0.1 },
            { from: 300, density: 0.3 },
        ];
        expect(resolvePattern(temp, { thresholds }).thresholds).toEqual([
            thresholds[1],
            thresholds[2],
        ]);
    });

    it('replaces category densities in order', () => {
        const densities = [1, 0.5, 0, 0.25, 0.75];
        expect(resolvePattern(uvindex, { densities }).thresholds).toEqual(
            [0, 2, 5, 7, 10].map((from, index) => ({ from, density: densities[index] })),
        );
    });
});
