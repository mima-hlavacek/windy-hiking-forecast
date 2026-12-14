<div class="slo-legend-bar">
    <div class="slo-legend-label">{label}</div>
    <canvas class="slo-legend-canvas" aria-hidden="true" use:ditherCanvas={bar.paint}></canvas>
    {#if bar.ticks.kind === 'categories'}
        <div class="slo-legend-ticks">
            {#each bar.ticks.ticks as tick}
                <span
                    class="slo-legend-tick slo-legend-category"
                    style:left="{tick.left}%"
                    style:width="{tick.width}%">{tick.label}</span
                >
            {/each}
        </div>
    {:else}
        <div class="slo-legend-ticks" use:thinTickLabels={bar.ticks}>
            {#each bar.ticks.ticks as tick}
                <span class="slo-legend-tick" style:left="{tick.left}%">{tick.label}</span>
            {/each}
        </div>
    {/if}
</div>

<script lang="ts">
    import { t } from '@windy/trans';

    import { ditherCanvas } from './ditherCanvas';
    import { toDisplay, unitConversion, unitSuffix } from './thresholds';
    import { thinTickLabels } from './tickLabels';

    import type { Metric } from '@windy/Metric';
    import type { Category, PatternSource } from './catalogue';
    import type { DitherPaint } from './ditherCanvas';
    import type { PatternSet, Threshold } from './thresholds';

    export let label: string;
    export let source: PatternSource;
    export let pattern: PatternSet;
    // Bumped when the user changes units, so that the tick labels are recomputed.
    export let unitsRevision: number;

    interface LegendBar {
        paint: DitherPaint;
        ticks: LegendTicks;
    }

    // Value ticks are centred on `left` (%), and those that would collide are hidden. Category
    // ticks span their whole segment, from `left` (%) over `width` (%).
    type LegendTicks =
        | { kind: 'values'; ticks: { label: string; left: number }[] }
        | { kind: 'categories'; ticks: { label: string; left: number; width: number }[] };

    $: bar = legendBar(source, pattern, unitsRevision);

    // The revision makes Svelte recompute ticks on unit changes.
    function legendBar(
        current: PatternSource,
        { color, thresholds }: PatternSet,
        _revision: number,
    ): LegendBar {
        const densities = thresholds.map(({ density }) => density);
        if ('categories' in current) {
            return { paint: { densities, color }, ticks: categoryTicks(current.categories) };
        }
        // The first segment stands for the values below the first threshold.
        return {
            paint: { densities: [0, ...densities], color },
            ticks: valueTicks(current.metric, thresholds),
        };
    }

    // Each tick marks where its threshold's segment starts. Only the last tick carries the unit,
    // which keeps the narrow segments of long legends readable.
    function valueTicks(metric: Metric, thresholds: ReadonlyArray<Threshold>): LegendTicks {
        const conversion = unitConversion(metric);
        const last = thresholds.length - 1;
        const ticks = thresholds.map(({ from }, i) => {
            const value = toDisplay(conversion, from);
            return {
                label: i === last ? `${value} ${unitSuffix(metric)}` : String(value),
                left: ((i + 1) / (thresholds.length + 1)) * 100,
            };
        });
        return { kind: 'values', ticks };
    }

    function categoryTicks(categories: ReadonlyArray<Category>): LegendTicks {
        const width = 100 / categories.length;
        const ticks = categories.map(({ key }, i) => ({ label: t[key], left: i * width, width }));
        return { kind: 'categories', ticks };
    }
</script>

<style lang="less">
    .slo-legend-bar {
        font-size: 11px;
        margin-bottom: 4px;
    }

    .slo-legend-label {
        margin-bottom: 2px;
        opacity: 0.7;
    }

    .slo-legend-canvas {
        display: block;
        box-sizing: border-box;
        width: 100%;
        height: 18px;
        border-radius: 2px;
        border: 1px solid #666;
        image-rendering: pixelated;
    }

    .slo-legend-ticks {
        position: relative;
        height: 12px;
        margin-top: 2px;
        font-size: 9px;
        opacity: 0.5;
    }

    .slo-legend-tick {
        position: absolute;
        top: 0;
        transform: translateX(-50%);
        white-space: nowrap;
    }

    .slo-legend-category {
        transform: none;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: center;
    }
</style>
