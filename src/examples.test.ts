import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STACK_EXAMPLES, withExample } from './examples';
import { parseSettings } from './settings';
import { cellsToDensity, legendThresholds } from './thresholds';
import type { Metric } from '@windy/Metric';
import type { OverlayId } from './catalogue';
import type { ExampleEntryLookup } from './examples';
import type { ColorScale } from './scaleColors';
import type { StoredSettings } from './settings';

const palette = [
    { from: 0, color: '#000080' },
    { from: 100, color: '#ffff00' },
];
const colorScale: ColorScale = { stops: () => palette, colorAt: () => '#808080' };
const entry = {
    defaults: {
        thresholds: legendThresholds([10, 20]),
        colorStops: [{ from: 10, color: '#ffffff' }],
        colorTransition: 'blend' as const,
    },
    source: { metric: {} as Metric },
    providers: [],
    accumulates: false,
    colorScale,
};
const entryFor: ExampleEntryLookup = () => entry;
const BASE_OVERLAYS = ['temp', 'radar', 'ftracker'];

const ownLayers: StoredSettings = {
    version: 2,
    stack: ['rain'],
    idToLayer: {
        rain: { overlay: 'rain', pattern: { colorStops: [{ from: 1, color: '#123456' }] } },
        clouds: { overlay: 'clouds' },
    },
    rememberStack: true,
    rememberBaseLayer: true,
};

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('withExample', () => {
    it.each(STACK_EXAMPLES)('stacks the layers of "$name" as described', example => {
        // when
        const applied = withExample(ownLayers, example, entryFor, id => BASE_OVERLAYS.includes(id));

        // then
        expect(applied?.baseOverlay).toBe(example.baseOverlay);
        expect(applied?.stack.map(id => applied.idToLayer[id].overlay)).toEqual(
            example.layers.map(({ overlay }) => overlay),
        );
        example.layers.forEach((layer, i) => {
            const saved = applied?.idToLayer[applied.stack[i]];
            const density = layer.singlePatternCells && cellsToDensity(layer.singlePatternCells);
            expect(saved?.pattern?.thresholds).toEqual(
                density === undefined ? undefined : [{ from: 10, density }],
            );
            expect(saved?.pattern?.colorStops).toEqual(layer.windyPalette ? palette : undefined);
            expect(saved?.hidesBelow).toBe(layer.showsLayersBelow ? false : undefined);
        });
        expect(applied?.idToLayer.rain).toEqual(ownLayers.idToLayer.rain);
    });

    it.each(STACK_EXAMPLES)('stores "$name" so that it loads back unchanged', example => {
        // given
        const applied = withExample(ownLayers, example, entryFor, () => true);

        // when
        const loaded = parseSettings(
            JSON.parse(JSON.stringify(applied)),
            () => entry,
            [],
            () => true,
        );

        // then
        expect(loaded).toEqual(applied);
        expect(console.warn).not.toHaveBeenCalled();
    });

    it('leaves the settings alone without a layer or the base overlay', () => {
        // given
        const [example] = STACK_EXAMPLES;
        const withoutRain = (overlay: OverlayId) => (overlay === 'rain' ? undefined : entry);

        // then
        expect(withExample(ownLayers, example, withoutRain, () => true)).toBeNull();
        expect(withExample(ownLayers, example, entryFor, () => false)).toBeNull();
    });
});
