<!-- The default slot holds the controls shown beside the label. A movable legend is dragged by its
     label, whose drag and click events are forwarded to the owner of the order. -->
<div class="slo-legend-bar">
    <div class="slo-legend-header">
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <span
            class="slo-legend-label"
            class:slo-legend-handle={movable}
            draggable={movable ? 'true' : 'false'}
            on:dragstart
            on:dragend
            on:click
        >
            {#if movable}
                <svg class="slo-legend-grip" viewBox="0 0 6 10" aria-hidden="true">
                    {#each [1, 5, 9] as y}
                        <circle cx="1" cy={y} r="1" fill="currentColor" />
                        <circle cx="5" cy={y} r="1" fill="currentColor" />
                    {/each}
                </svg>
            {/if}
            <span class="slo-legend-title">{label}</span>
        </span>
        <slot />
    </div>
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
                <span
                    class="slo-legend-tick"
                    class:slo-legend-tick-end={tick.left >= 100}
                    style:left="{tick.left}%">{tick.label}</span
                >
            {/each}
        </div>
    {/if}
    {#if accumulationHours !== undefined}
        <label class="slo-accumulation-window">
            Accumulation
            <input
                type="number"
                inputmode="numeric"
                min={MIN_ACCUMULATION_HOURS}
                max={MAX_ACCUMULATION_HOURS}
                step="1"
                value={accumulationHours}
                aria-label="Accumulation hours for {label}"
                on:keydown={event => {
                    if (event.key === 'Enter') {
                        saveDuration(event.currentTarget);
                    }
                }}
                on:blur={event => saveDuration(event.currentTarget)}
                on:wheel={event => event.currentTarget.blur()}
            />
            hours
        </label>
    {/if}
</div>

<script lang="ts">
    import { t } from '@windy/trans';
    import { createEventDispatcher } from 'svelte';

    import { MAX_ACCUMULATION_HOURS, MIN_ACCUMULATION_HOURS } from './accumulation';
    import { ditherCanvas } from './ditherCanvas';
    import { legendPosition } from './legendAxis';
    import { patternColorAt } from './patternColors';
    import { toDisplay, unitConversion, unitSuffix } from './thresholds';
    import { thinTickLabels } from './tickLabels';

    import type { Metric } from '@windy/Metric';
    import type { Category, PatternSource } from './catalogue';
    import type { DitherPaint } from './ditherCanvas';
    import type { LegendSpan } from './legendAxis';
    import type { PatternSet } from './thresholds';

    export let label: string;
    export let source: PatternSource;
    export let pattern: PatternSet;
    // Which end of the dither matrix the layer fills from, so the legend shows the map's cells.
    export let fillsFromTop = false;
    export let accumulationHours: number | undefined = undefined;
    export let movable = false;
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

    const dispatch = createEventDispatcher<{ duration: number }>();

    $: bar = legendBar(source, pattern, fillsFromTop, unitsRevision);

    function saveDuration(input: HTMLInputElement) {
        if (accumulationHours === undefined) {
            return;
        }
        const entered = input.valueAsNumber;
        const duration = Number.isFinite(entered)
            ? Math.min(
                  MAX_ACCUMULATION_HOURS,
                  Math.max(MIN_ACCUMULATION_HOURS, Math.round(entered)),
              )
            : accumulationHours;
        input.valueAsNumber = duration;
        if (duration !== accumulationHours) {
            dispatch('duration', duration);
        }
    }

    // The revision makes Svelte recompute ticks on unit changes.
    function legendBar(
        current: PatternSource,
        set: PatternSet,
        fromTop: boolean,
        _revision: number,
    ): LegendBar {
        const { thresholds } = set;
        const colorAt = patternColorAt(set);
        if ('categories' in current) {
            // Any value above the last bound falls in the last category.
            const categorySegments = thresholds.map(({ from, density }, i) => ({
                density,
                from,
                to: thresholds[i + 1]?.from ?? from + 1,
            }));
            return {
                paint: { segments: categorySegments, colorAt, fillsFromTop: fromTop },
                ticks: categoryTicks(current.categories),
            };
        }
        // A lone colour stop or threshold applies to every value, so it marks no change.
        const colorChanges = (set.colorStops.length > 1 ? set.colorStops : []).map(
            ({ from }) => from,
        );
        const [lone] = thresholds.length === 1 ? thresholds : [];
        // A lone threshold's single segment spans the colour stops.
        if (lone) {
            const span = [lone.from, ...colorChanges];
            const loneSegment = {
                density: lone.density,
                from: Math.min(...span),
                to: Math.max(...span),
            };
            return {
                paint: { segments: [loneSegment], colorAt, fillsFromTop: fromTop },
                ticks: valueTicks(current.metric, [loneSegment], colorChanges),
            };
        }
        // Each threshold's segment blends from its value to the next threshold's, the last one
        // to the last colour stop beyond it. The first segment stands for the values below the
        // first threshold, where nothing is drawn.
        const lastStop = Math.max(...colorChanges);
        const lowest = thresholds[0]?.from ?? 0;
        const segments = [
            { density: 0, from: lowest, to: lowest },
            ...thresholds.map(({ from, density }, i) => ({
                density,
                from,
                to: thresholds[i + 1]?.from ?? Math.max(from, lastStop),
            })),
        ];
        const changes = [...thresholds.map(({ from }) => from), ...colorChanges];
        return {
            paint: { segments, colorAt, fillsFromTop: fromTop },
            ticks: valueTicks(current.metric, segments, changes),
        };
    }

    // A tick marks each value where the density or the colour changes: a threshold where its
    // segment starts, a colour stop where it falls within its segment. Only the last tick carries
    // the unit, which keeps the narrow segments of long legends readable.
    function valueTicks(
        metric: Metric,
        spans: ReadonlyArray<LegendSpan>,
        changes: ReadonlyArray<number>,
    ): LegendTicks {
        const conversion = unitConversion(metric);
        const placed = [...new Set(changes)]
            .sort((a, b) => a - b)
            .flatMap(value => {
                const position = legendPosition(spans, value);
                return position === null ? [] : [{ value, left: position * 100 }];
            });
        const last = placed.length - 1;
        const ticks = placed.map(({ value, left }, i) => {
            const shown = toDisplay(conversion, value);
            return { label: i === last ? `${shown} ${unitSuffix(metric)}` : String(shown), left };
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

    .slo-legend-header {
        display: flex;
        align-items: center;
        gap: 4px;
        margin-bottom: 2px;
    }

    .slo-legend-label {
        display: flex;
        flex: 1;
        align-items: center;
        gap: 4px;
        min-width: 0;
        opacity: 0.7;
    }

    .slo-legend-title {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* The highlight spans the whole handle, so that it shows where a drag can start. */
    .slo-legend-handle {
        margin-inline: -2px;
        padding-inline: 2px;
        border-radius: 3px;
        cursor: grab;
        user-select: none;

        &:hover {
            background: rgba(255, 255, 255, 0.1);
            opacity: 1;
        }
    }

    .slo-legend-grip {
        flex: none;
        width: 6px;
        height: 10px;
    }

    /* Windy's small mobile pane is used by touch, which needs a taller drag handle. */
    :global(.plugin-mobile-bottom-small) {
        .slo-legend-label {
            min-height: 24px;
        }

        .slo-legend-grip {
            width: 8px;
            height: 13px;
        }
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

    /* A colour stop can end the bar, where a centred label would stick out of the legend. */
    .slo-legend-tick-end {
        transform: translateX(-100%);
    }

    .slo-legend-category {
        transform: none;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: center;
    }

    .slo-accumulation-window {
        display: flex;
        align-items: center;
        gap: 4px;
        font-variant-numeric: tabular-nums;
    }

    .slo-accumulation-window input {
        box-sizing: border-box;
        width: 5em;
        height: 22px;
        padding: 0 4px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.25);
        color: inherit;
        font: inherit;
        color-scheme: dark;
    }
</style>
