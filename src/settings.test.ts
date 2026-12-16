import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    parseSettings,
    resolvePattern,
    startupLayers,
    withAddedLayer,
    withLayer,
    withMovedLayer,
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
import type { PatternSet, Threshold } from './thresholds';

type Entry = NonNullable<ReturnType<EntryLookup>>;

function singleColor(thresholds: Threshold[], color: string): PatternSet {
    return {
        thresholds,
        colorStops: [{ from: thresholds[0].from, color }],
        colorTransition: 'blend',
    };
}

const UV_BOUNDS = [0, 2, 5, 7, 10];

const temp: Entry = {
    defaults: singleColor(legendThresholds([252, 262, 272]), '#ffffff'),
    source: { metric: {} as Metric },
    providers: ['ecmwf', 'gfs', 'icon', 'iconD2'],
    accumulates: false,
};
const uvindex: Entry = {
    defaults: {
        thresholds: categoryThresholds(UV_BOUNDS),
        colorStops: UV_BOUNDS.map(from => ({ from, color: '#ffffff' })),
        colorTransition: 'step',
    },
    source: { categories: UV_BOUNDS.map(bound => ({ bound, key: 'SFC' })) },
    providers: ['cams'],
    accumulates: false,
};
const catalogue = new Map<string, Entry>([
    ['temp', temp],
    ['uvindex', uvindex],
    ['clouds', { ...temp, defaults: singleColor([...CLOUD_THRESHOLDS], '#ffffff') }],
    ['rain', { ...temp, defaults: singleColor([...RAIN_THRESHOLDS], '#000000') }],
    ['rainAccu', { ...temp, accumulates: true }],
]);
const LEVELS: ReadonlyArray<LevelId> = ['surface', '100m', '975h', '850h', '500h', '10h'];

const colorArbitrary = fc
    .integer({ min: 0, max: 0xffffff })
    .map(n => `#${n.toString(16).padStart(6, '0')}`);
const densityArbitrary = fc.double({ min: 0, max: 1, noNaN: true }).map(value => value + 0);
const thresholdArbitrary = fc.record({ from: fc.integer(), density: densityArbitrary });
const colorStopArbitrary = fc.record({ from: fc.integer(), color: colorArbitrary });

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
    ])('validates colour stop colour $color', ({ color, valid }) => {
        const colorStops = [{ from: 270, color }];
        const settings = withStoredLayer('temp', { overlay: 'temp', pattern: { colorStops } });
        expect(settings.idToLayer.temp.pattern?.colorStops).toEqual(valid ? colorStops : undefined);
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

    it.each([
        { overlay: 'rainAccu', hours: 1, saved: 1 },
        { overlay: 'rainAccu', hours: 336, saved: 336 },
        { overlay: 'rainAccu', hours: 0, saved: undefined },
        { overlay: 'rainAccu', hours: 337, saved: undefined },
        { overlay: 'rainAccu', hours: 1.5, saved: undefined },
        { overlay: 'rainAccu', hours: '12', saved: undefined },
        { overlay: 'rain', hours: 12, saved: undefined },
    ])('validates a stored duration ($overlay, $hours)', ({ overlay, hours, saved }) => {
        const settings = withStoredLayer(overlay, { overlay, accumulationHours: hours });

        expect(settings.idToLayer[overlay].accumulationHours).toBe(saved);
    });

    it('preserves independent edits and priority for copies of the same field on reload', () => {
        const pattern = fc.record({
            thresholds: fc.array(thresholdArbitrary, { maxLength: MAX_THRESHOLDS }),
            colorStops: fc.array(colorStopArbitrary, { minLength: 1, maxLength: MAX_THRESHOLDS }),
        });
        const edits = fc.record({
            pattern,
            source: fc.record({
                product: fc.constantFrom(...temp.providers),
                level: fc.constantFrom(...LEVELS),
            }),
            accumulationHours: fc.integer({ min: 1, max: 336 }),
            hidesBelow: fc.boolean(),
        });
        fc.assert(
            fc.property(edits, edits, (first, second) => {
                const twoCopies = withAddedLayer(withAddedLayer(defaults, 'rainAccu'), 'rainAccu');
                const edited = withLayer(
                    withLayer(twoCopies, 'rainAccu', first),
                    'rainAccu-2',
                    second,
                );
                const reordered = {
                    ...edited,
                    stack: ['rainAccu-2', ...edited.stack.slice(0, -1)],
                };

                expect(parse(JSON.parse(JSON.stringify(reordered)))).toEqual(reordered);
            }),
        );
        expect(console.warn).not.toHaveBeenCalled();
    });

    it('moves a layer to the requested priority and keeps the others in order', () => {
        const stackAndMove = fc
            .uniqueArray(fc.constantFrom(...catalogue.keys()), { minLength: 1 })
            .chain(stack =>
                fc.tuple(
                    fc.constant(stack),
                    fc.constantFrom(...stack),
                    fc.nat({ max: stack.length - 1 }),
                ),
            );
        fc.assert(
            fc.property(stackAndMove, ([stack, id, index]) => {
                const settings = { ...defaults, stack };

                const moved = withMovedLayer(settings, id, index);

                expect(moved.stack).toHaveLength(stack.length);
                expect(moved.stack[index]).toBe(id);
                expect(moved.stack.filter(layerId => layerId !== id)).toEqual(
                    stack.filter(layerId => layerId !== id),
                );
                expect(moved).toEqual({ ...settings, stack: moved.stack });
            }),
        );
    });

    it('reuses an inactive entry and resets its thresholds independently of the model', () => {
        const source = { product: 'gfs', level: 'surface' } as const;
        const pattern = { colorStops: [{ from: 10, color: '#111111' }] };
        const edited = withLayer(defaults, 'clouds', { source, pattern });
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
        const colorStops = [{ from: 260, color: '#ff0000' }];
        const pattern = resolvePattern(temp, { colorStops });
        expect(pattern).toEqual({ ...temp.defaults, colorStops });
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

    it('replaces category densities and colours in order', () => {
        const densities = [1, 0.5, 0, 0.25, 0.75];
        const colors = ['#000000', '#111111', '#222222', '#333333', '#444444'];
        expect(resolvePattern(uvindex, { densities, colors })).toEqual({
            thresholds: UV_BOUNDS.map((from, index) => ({ from, density: densities[index] })),
            colorStops: UV_BOUNDS.map((from, index) => ({ from, color: colors[index] })),
            colorTransition: 'step',
        });
    });
});
