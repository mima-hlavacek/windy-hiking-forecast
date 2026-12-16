<svelte:window on:mousedown|capture={pressMouse} on:mouseup|capture={releaseMouse} />

<section class="slo-editor" bind:this={editor}>
    <div class="slo-editor-group">
        <div class="slo-editor-heading">{group.units ? 'Pattern' : 'Categories'}</div>
        {#each group.thresholdRows as row, i (row.from)}
            <div class="slo-editor-row" data-list="thresholds" data-from={row.from}>
                {#if group.units && group.thresholdRows.length > 1}
                    {@const units = group.units}
                    <label class="slo-editor-value">
                        above
                        <input
                            type="number"
                            class="slo-editor-number"
                            step={units.step}
                            value={row.value}
                            aria-label="{group.label} threshold in {units.suffix}"
                            on:keydown={event => commitOnEnter('thresholds', row, event)}
                            on:blur={event =>
                                commitOnBlur(
                                    'thresholds',
                                    row,
                                    event.currentTarget,
                                    event.relatedTarget,
                                )}
                            on:wheel={event => event.currentTarget.blur()}
                        />
                        {units.suffix}
                    </label>
                {:else if group.units}
                    <span class="slo-editor-value">every value</span>
                {:else}
                    <span class="slo-editor-category">{row.name}</span>
                {/if}
                <label class="slo-editor-value slo-editor-density">
                    <input
                        type="number"
                        class="slo-editor-number slo-editor-cells"
                        min="0"
                        max="64"
                        step="1"
                        value={densityToCells(row.density)}
                        aria-label="{group.label} density in sixty-fourths, {row.name}"
                        title="Cells drawn of every 64"
                        on:change={event => saveDensity(i, event.currentTarget)}
                        on:wheel={event => event.currentTarget.blur()}
                    />
                    /64
                </label>
                {#if !group.units}
                    <input
                        type="color"
                        class="slo-editor-color"
                        value={row.color}
                        aria-label="{group.label} colour, {row.name}"
                        title="Category colour"
                        on:input={event => previewStopColor(i, event.currentTarget.value)}
                        on:change={event => saveStopColor(i, event.currentTarget.value)}
                    />
                {/if}
                <canvas
                    class="slo-editor-swatch"
                    aria-hidden="true"
                    use:ditherCanvas={swatchPaint(row)}
                ></canvas>
                {#if group.units}
                    <button
                        type="button"
                        class="slo-editor-remove"
                        aria-label="Remove threshold {row.name}"
                        title="Remove threshold"
                        on:click={() => removeRow('thresholds', i)}
                    >
                        ×
                    </button>
                {/if}
            </div>
        {/each}
        {#if group.units}
            {@const units = group.units}
            <div class="slo-editor-list-actions">
                <button
                    type="button"
                    class="slo-editor-button"
                    disabled={!group.canAddThreshold}
                    on:click={() => addRow('thresholds', units)}
                >
                    Add threshold
                </button>
                <button
                    type="button"
                    class="slo-editor-button"
                    title="Draws one pattern over every value"
                    on:click={clearThresholds}
                >
                    Clear
                </button>
                <button type="button" class="slo-editor-button" on:click={resetThresholds}>
                    Reset to defaults
                </button>
            </div>
        {:else}
            <div class="slo-editor-list-actions">
                {#if entry.colorScale}
                    {@const scale = entry.colorScale}
                    <button
                        type="button"
                        class="slo-editor-button"
                        title="Colours the categories as Windy does"
                        on:click={() => importScaleColors(scale)}
                    >
                        Windy palette
                    </button>
                {/if}
                <button type="button" class="slo-editor-button" on:click={resetThresholds}>
                    Reset to defaults
                </button>
            </div>
        {/if}
    </div>
    {#if group.units}
        {@const units = group.units}
        <div class="slo-editor-group">
            <div class="slo-editor-heading">Colours</div>
            {#each group.colorRows as row, i (row.from)}
                <div class="slo-editor-row" data-list="colorStops" data-from={row.from}>
                    {#if group.colorRows.length > 1}
                        <label class="slo-editor-value">
                            at
                            <input
                                type="number"
                                class="slo-editor-number"
                                step={units.step}
                                value={row.value}
                                aria-label="{group.label} colour stop in {units.suffix}"
                                on:keydown={event => commitOnEnter('colorStops', row, event)}
                                on:blur={event =>
                                    commitOnBlur(
                                        'colorStops',
                                        row,
                                        event.currentTarget,
                                        event.relatedTarget,
                                    )}
                                on:wheel={event => event.currentTarget.blur()}
                            />
                            {units.suffix}
                        </label>
                    {:else}
                        <span class="slo-editor-value">every value</span>
                    {/if}
                    <input
                        type="color"
                        class="slo-editor-color slo-editor-stop-color"
                        value={row.color}
                        aria-label="{group.label} colour, {row.name}"
                        title="Colour"
                        on:input={event => previewStopColor(i, event.currentTarget.value)}
                        on:change={event => saveStopColor(i, event.currentTarget.value)}
                    />
                    <button
                        type="button"
                        class="slo-editor-remove"
                        disabled={group.colorRows.length <= 1}
                        aria-label="Remove colour {row.name}"
                        title="Remove colour"
                        on:click={() => removeRow('colorStops', i)}
                    >
                        ×
                    </button>
                </div>
            {/each}
            <div class="slo-editor-list-actions">
                <button
                    type="button"
                    class="slo-editor-button"
                    disabled={!group.canAddColor}
                    on:click={() => addRow('colorStops', units)}
                >
                    Add colour
                </button>
                <button
                    type="button"
                    class="slo-editor-button"
                    title="Returns to the layer's default colour for every value"
                    on:click={clearColors}
                >
                    Clear
                </button>
                {#if entry.colorScale}
                    {@const scale = entry.colorScale}
                    <button
                        type="button"
                        class="slo-editor-button"
                        title="Replaces the colours with Windy's colour scale"
                        on:click={() => importScaleColors(scale)}
                    >
                        Windy palette
                    </button>
                {/if}
            </div>
        </div>
    {/if}
</section>

<script lang="ts">
    import { t } from '@windy/trans';
    import { createEventDispatcher, tick } from 'svelte';

    import { ditherCanvas } from './ditherCanvas';
    import { patternColorAt } from './patternColors';
    import { categoryScaleColors, scaleColorStops } from './scaleColors';
    import {
        cellsToDensity,
        densityToCells,
        roundToPrecision,
        toBase,
        toDisplay,
        unitConversion,
        unitStep,
        unitSuffix,
        withAddedRow,
        withDensity,
        withRowValue,
        withStopColor,
        withoutRow,
    } from './thresholds';

    import type { Metric } from '@windy/Metric';
    import type { CatalogueEntry } from './catalogue';
    import type { DitherPaint } from './ditherCanvas';
    import type { ColorScale } from './scaleColors';
    import type { PatternOverride } from './settings';
    import type { PatternSet, UnitConversion } from './thresholds';

    export let entry: CatalogueEntry;
    export let pattern: PatternSet;
    // Which end of the dither matrix the layer fills from, so the swatches show the map's cells.
    export let fillsFromTop = false;
    // Bumped when the user changes units, so that the rows are shown in the new unit.
    export let unitsRevision: number;

    const dispatch = createEventDispatcher<{
        preview: PatternSet;
        save: PatternOverride;
    }>();

    // A cleared pattern draws half of every 64 cells.
    const CLEARED_CELLS = 32;

    // The lists of a numeric pattern whose rows the user places by value.
    type ValueList = 'thresholds' | 'colorStops';

    interface Units {
        conversion: UnitConversion;
        suffix: string;
        step: number;
    }

    interface Group {
        label: string;
        set: PatternSet;
        units: Units | null; // null for categorical patterns, whose rows are fixed
        thresholdRows: ThresholdRow[]; // aligned with set.thresholds
        colorRows: ColorRow[]; // aligned with set.colorStops, empty for categorical patterns
        // False at the row limit and where the unit has no higher value.
        canAddThreshold: boolean;
        canAddColor: boolean;
    }

    // Rows are keyed by `from`, which is unique within a list, so that a focused control stays
    // with its row when a commit re-sorts the rows.
    interface ThresholdRow {
        from: number; // the threshold in base units
        name: string; // "above 10 %" or the category; labels the row's controls
        value: number | null; // the threshold in display units, null for categories
        density: number;
        color: string; // drawn just above the threshold, or the category's
    }

    interface ColorRow {
        from: number; // the stop in base units
        name: string; // "at 10 %"; labels the row's controls
        value: number; // the stop in display units
        color: string;
    }

    let editor: HTMLElement;
    // Whether the primary button, the one that clicks, is down after a press inside the editor.
    let pressedInside = false;
    // The commit of a value whose input lost the focus to that press, see `commitOnBlur`.
    let held: { commit: () => void; revert: () => void } | null = null;

    $: group = editorGroup(entry, pattern, unitsRevision);
    // A cleared pattern starts again from the layer's lowest default threshold.
    $: firstThreshold = entry.defaults.thresholds[0];

    // Only a value the user settles on is committed, on Enter or when the input loses focus: a
    // value equal to another row's replaces that row, and Chrome fires `change` on every arrow-key
    // step, so stepping past a neighbour would delete it. The wheel would step a focused input too,
    // so it takes the focus away and scrolls the panel instead.
    //
    // Committing moves rows. When a mouse press inside the editor takes the focus, the commit waits
    // until the press's click has been dispatched: rows moving between mousedown and mouseup would
    // send the click to neither control, and waiting lets the click act on the rows the user saw.
    function commitOnBlur(
        list: ValueList,
        row: { from: number; value: number | null },
        input: HTMLInputElement,
        next: EventTarget | null,
    ) {
        if (!pressedInside) {
            void commit(list, row.from, input, next);
            return;
        }
        held = {
            commit: () => void commit(list, row.from, input, document.activeElement),
            revert: () => {
                input.value = String(row.value);
            },
        };
    }

    function commitOnEnter(list: ValueList, row: { from: number }, event: KeyboardEvent) {
        if (event.key === 'Enter' && event.currentTarget instanceof HTMLInputElement) {
            void commit(list, row.from, event.currentTarget, event.currentTarget);
        }
    }

    function pressMouse(event: MouseEvent) {
        pressedInside =
            event.button === 0 &&
            event.target instanceof Node &&
            editor?.contains(event.target) === true;
    }

    // Browsers dispatch the click in the same task as its mouseup, so a timeout runs after it.
    function releaseMouse() {
        pressedInside = false;
        if (held) {
            setTimeout(() => {
                held?.commit();
                held = null;
            });
        }
    }

    // A committed value is a new key, so its row is rendered anew in its sorted place, and the rows
    // that showed the same value are dropped. The focus, or the control it was moving to, would go
    // with them, so it moves to the same control of the new row.
    async function commit(
        list: ValueList,
        from: number,
        input: HTMLInputElement,
        focused: EventTarget | null,
    ) {
        const committed = commitValue(list, from, input);
        if (committed === null || !(focused instanceof HTMLElement)) {
            return;
        }
        await tick();
        const oldRow = focused.isConnected ? null : focused.closest('.slo-editor-row');
        const newRow = editor?.querySelector(`[data-list="${list}"][data-from="${committed}"]`);
        if (oldRow && newRow) {
            rowControls(newRow)[rowControls(oldRow).indexOf(focused)]?.focus();
        }
    }

    // Returns the committed value in base units, or null when the value didn't change or the row
    // no longer exists: the click that held the commit back removed it, or the commit itself
    // replaced it (the browser then sends a blur from the removed input, whose `from` is stale).
    function commitValue(list: ValueList, from: number, input: HTMLInputElement): number | null {
        const { set, units } = group;
        const index = rowsOf(list).findIndex(row => row.from === from);
        if (!units || index < 0) {
            return null;
        }
        const { conversion } = units;
        const display = roundToPrecision(input.valueAsNumber, conversion.precision);
        const shown = toDisplay(conversion, from);
        // Svelte leaves the input alone when the row's value doesn't change, so a value stored as
        // the current one (12 bft is stored as "above 11") is put back here.
        if (
            !Number.isFinite(display) ||
            toDisplay(conversion, toBase(conversion, display)) === shown
        ) {
            input.value = String(shown);
            return null;
        }
        dispatch(
            'save',
            list === 'thresholds'
                ? { thresholds: withRowValue(set.thresholds, index, display, conversion) }
                : { colorStops: withRowValue(set.colorStops, index, display, conversion) },
        );
        return toBase(conversion, display);
    }

    // Without stored rows the pattern takes the layer's defaults. A value whose commit waits for
    // this click is dropped with the other edits. Its row can keep its value, and then Svelte
    // leaves the typed text in the input, so it is put back here.
    function resetThresholds() {
        held?.revert();
        held = null;
        dispatch(
            'save',
            group.units ? { thresholds: undefined } : { densities: undefined, colors: undefined },
        );
    }

    function addRow(list: ValueList, { conversion }: Units) {
        const { set } = group;
        dispatch(
            'save',
            list === 'thresholds'
                ? { thresholds: withAddedRow(set.thresholds, conversion, firstThreshold) }
                : { colorStops: withAddedRow(set.colorStops, conversion, set.colorStops[0]) },
        );
    }


    // A lone threshold applies to every value, wherever it sits. A value whose commit waits for
    // this click would bring back a row, so it is dropped.
    function clearThresholds() {
        held = null;
        const from = firstThreshold?.from ?? 0;
        dispatch('save', { thresholds: [{ from, density: cellsToDensity(CLEARED_CELLS) }] });
    }

    // Without a stored list the pattern takes its default colour stops, a single colour.
    function clearColors() {
        held = null;
        dispatch('save', { colorStops: undefined });
    }

    function removeRow(list: ValueList, index: number) {
        const { set } = group;
        dispatch(
            'save',
            list === 'thresholds'
                ? { thresholds: withoutRow(set.thresholds, index) }
                : { colorStops: withoutRow(set.colorStops, index) },
        );
    }

    // A density doesn't move rows, so unlike a threshold it can be saved on every `change`.
    function saveDensity(index: number, input: HTMLInputElement) {
        const shown = densityToCells(group.thresholdRows[index].density);
        const density = cellsToDensity(input.valueAsNumber);
        // Svelte leaves the input alone when the row's cell count doesn't change, so an emptied
        // field, or a value that rounds or clamps to the current one, is put back here.
        if (!Number.isFinite(density) || densityToCells(density) === shown) {
            input.value = String(shown);
            return;
        }
        const thresholds = withDensity(group.set.thresholds, index, density);
        dispatch(
            'save',
            group.units ? { thresholds } : { densities: thresholds.map(th => th.density) },
        );
    }

    function previewStopColor(index: number, color: string) {
        const colorStops = withStopColor(group.set.colorStops, index, color);
        dispatch('preview', { ...group.set, colorStops });
    }

    // Categorical patterns store one colour per category, so all of them are saved.
    function saveStopColor(index: number, color: string) {
        const colorStops = withStopColor(group.set.colorStops, index, color);
        dispatch(
            'save',
            group.units ? { colorStops } : { colors: colorStops.map(stop => stop.color) },
        );
    }

    // The scale is read now, so it is the user's custom one if they have made one since.
    function importScaleColors(scale: ColorScale) {
        const { units, set } = group;
        dispatch(
            'save',
            units
                ? { colorStops: scaleColorStops(scale) }
                : { colors: categoryScaleColors(set.thresholds.map(({ from }) => from), scale) },
        );
    }

    function swatchPaint({ density, color }: ThresholdRow): DitherPaint {
        return { segments: [{ density, from: 0, to: 0 }], colorAt: () => color, fillsFromTop };
    }

    function rowsOf(list: ValueList): ReadonlyArray<{ from: number }> {
        return list === 'thresholds' ? group.set.thresholds : group.set.colorStops;
    }

    // The revision makes Svelte recompute rows on unit changes.
    function editorGroup(
        { name: label, source }: CatalogueEntry,
        set: PatternSet,
        _revision: number,
    ): Group {
        if ('categories' in source) {
            const categoryRows = set.thresholds.map(({ from, density }, i) => ({
                from,
                name: t[source.categories[i].key],
                value: null,
                density,
                color: set.colorStops[i].color,
            }));
            return {
                label,
                set,
                units: null,
                thresholdRows: categoryRows,
                colorRows: [],
                canAddThreshold: false,
                canAddColor: false,
            };
        }
        const units = unitsOf(source.metric);
        const { conversion, suffix } = units;
        const colorAt = patternColorAt(set);
        const thresholdRows = set.thresholds.map(({ from, density }) => {
            const value = toDisplay(conversion, from);
            return { from, name: `above ${value} ${suffix}`, value, density, color: colorAt(from) };
        });
        const colorRows = set.colorStops.map(({ from, color }) => {
            const value = toDisplay(conversion, from);
            return { from, name: `at ${value} ${suffix}`, value, color };
        });
        return {
            label,
            set,
            units,
            thresholdRows,
            colorRows,
            canAddThreshold: canAdd(set.thresholds, conversion),
            canAddColor: canAdd(set.colorStops, conversion),
        };
    }

    function unitsOf(metric: Metric): Units {
        const conversion = unitConversion(metric);
        return { conversion, suffix: unitSuffix(metric), step: unitStep(conversion) };
    }

    function canAdd(rows: ReadonlyArray<{ from: number }>, conversion: UnitConversion): boolean {
        return withAddedRow(rows, conversion, { from: 0 }).length > rows.length;
    }

    // The rows of a list share their layout, so a control's position names its role.
    function rowControls(row: Element): HTMLElement[] {
        return Array.from(row.querySelectorAll<HTMLElement>('input, button'));
    }
</script>

<style lang="less">
    .slo-editor {
        font-size: 11px;
        color-scheme: dark;
    }

    .slo-editor-group {
        margin-top: 6px;
    }

    .slo-editor-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 2px;
    }

    .slo-editor-color {
        width: 24px;
        height: 16px;
        padding: 0;
        border: 1px solid rgba(255, 255, 255, 0.3);
        border-radius: 2px;
        background: none;
        cursor: pointer;

        &::-webkit-color-swatch-wrapper {
            padding: 0;
        }

        &::-webkit-color-swatch {
            border: none;
        }
    }

    .slo-editor-row {
        display: flex;
        align-items: center;
        gap: 4px;
        min-height: 22px;
    }

    .slo-editor-value {
        display: flex;
        align-items: center;
        gap: 3px;
        white-space: nowrap;
        opacity: 0.9;
    }

    .slo-editor-number {
        box-sizing: border-box;
        width: 4.5em;
        height: 18px;
        padding: 0 2px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.25);
        color: inherit;
        font: inherit;
    }

    .slo-editor-category {
        flex: 0 0 7em;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        opacity: 0.9;
    }

    /* Pushed next to the swatch, which shows the density it sets. */
    .slo-editor-density {
        margin-left: auto;
    }

    .slo-editor-cells {
        width: 3.5em;
    }

    .slo-editor-stop-color {
        margin-left: auto;
    }

    .slo-editor-swatch {
        flex: 0 0 auto;
        box-sizing: border-box;
        width: 26px;
        height: 14px;
        border: 1px solid #666;
        border-radius: 2px;
        image-rendering: pixelated;
    }

    .slo-editor-remove {
        flex: 0 0 auto;
        width: 18px;
        height: 18px;
        padding: 0;
        border: none;
        border-radius: 3px;
        background: rgba(255, 255, 255, 0.1);
        color: inherit;
        font-size: 13px;
        line-height: 18px;
        cursor: pointer;
    }

    .slo-editor-button {
        margin-top: 4px;
        padding: 2px 8px;
        border: none;
        border-radius: 3px;
        background: rgba(255, 255, 255, 0.12);
        color: inherit;
        font: inherit;
        cursor: pointer;
    }

    .slo-editor-list-actions {
        display: flex;
        flex-wrap: wrap;
        column-gap: 6px;
    }

    .slo-editor-remove:disabled,
    .slo-editor-button:disabled {
        cursor: default;
        opacity: 0.35;
    }
</style>
