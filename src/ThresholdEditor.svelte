<svelte:window on:mousedown|capture={pressMouse} on:mouseup|capture={releaseMouse} />

<section class="slo-editor" bind:this={editor}>
    <div class="slo-editor-group">
        <div class="slo-editor-heading">
            <span>Thresholds</span>
            <input
                type="color"
                class="slo-editor-color"
                value={group.set.color}
                aria-label="{group.label} colour"
                title="Pattern colour"
                on:input={event => previewColor(event.currentTarget.value)}
                on:change={event => saveColor(event.currentTarget.value)}
            />
        </div>
        {#each group.rows as row, i (row.from)}
            <div class="slo-editor-row" data-from={row.from}>
                {#if group.units}
                    {@const units = group.units}
                    <label class="slo-editor-value">
                        above
                        <input
                            type="number"
                            class="slo-editor-number"
                            step={units.step}
                            value={row.value}
                            aria-label="{group.label} threshold in {units.suffix}"
                            on:keydown={event => {
                                if (event.key === 'Enter') {
                                    const input = event.currentTarget;
                                    void commit(row.from, input, input);
                                }
                            }}
                            on:blur={event =>
                                commitOnBlur(row, event.currentTarget, event.relatedTarget)}
                            on:wheel={event => event.currentTarget.blur()}
                        />
                        {units.suffix}
                    </label>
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
                <canvas
                    class="slo-editor-swatch"
                    aria-hidden="true"
                    use:ditherCanvas={{ densities: [row.density], color: group.set.color }}
                ></canvas>
                {#if group.units}
                    <button
                        type="button"
                        class="slo-editor-remove"
                        disabled={group.rows.length <= 1}
                        aria-label="Remove threshold {row.name}"
                        title="Remove threshold"
                        on:click={() => removeThreshold(i)}
                    >
                        ×
                    </button>
                {/if}
            </div>
        {/each}
        {#if group.units}
            {@const units = group.units}
            <button
                type="button"
                class="slo-editor-button"
                disabled={!units.canAdd}
                on:click={() => addThreshold(units)}
            >
                Add threshold
            </button>
        {/if}
    </div>
    <button type="button" class="slo-editor-button slo-editor-reset" on:click={resetToDefaults}>
        Reset to defaults
    </button>
</section>

<script lang="ts">
    import { t } from '@windy/trans';
    import { createEventDispatcher, tick } from 'svelte';

    import { ditherCanvas } from './ditherCanvas';
    import {
        cellsToDensity,
        densityToCells,
        roundToPrecision,
        toBase,
        toDisplay,
        unitConversion,
        unitStep,
        unitSuffix,
        withAddedThreshold,
        withDensity,
        withThresholdValue,
        withoutThreshold,
    } from './thresholds';

    import type { Metric } from '@windy/Metric';
    import type { CatalogueEntry } from './catalogue';
    import type { PatternOverride } from './settings';
    import type { PatternSet, Threshold, UnitConversion } from './thresholds';

    export let entry: CatalogueEntry;
    export let pattern: PatternSet;
    // Bumped when the user changes units, so that the rows are shown in the new unit.
    export let unitsRevision: number;

    const dispatch = createEventDispatcher<{
        preview: PatternSet;
        save: PatternOverride;
        reset: void;
    }>();

    interface Units {
        conversion: UnitConversion;
        suffix: string;
        step: number;
        canAdd: boolean; // false at the row limit and where the unit has no higher value
    }

    interface Group {
        label: string;
        set: PatternSet;
        units: Units | null; // null for categorical patterns, whose rows are fixed
        rows: Row[]; // aligned with set.thresholds
    }

    // Rows are keyed by `from`, which is unique within a pattern, so that a focused control stays
    // with its threshold when a commit re-sorts the rows.
    interface Row {
        from: number; // the threshold in base units
        name: string; // "above 10 %" or the category; labels the row's controls
        value: number | null; // the threshold in display units, null for categories
        density: number;
    }

    let editor: HTMLElement;
    // Whether the primary button, the one that clicks, is down after a press inside the editor.
    let pressedInside = false;
    // The commit of a value whose input lost the focus to that press, see `commitOnBlur`.
    let held: { commit: () => void; revert: () => void } | null = null;

    $: group = editorGroup(entry, pattern, unitsRevision);

    // Only a value the user settles on is committed, on Enter or when the input loses focus: a
    // value equal to another row's replaces that row, and Chrome fires `change` on every arrow-key
    // step, so stepping past a neighbour would delete it. The wheel would step a focused input too,
    // so it takes the focus away and scrolls the panel instead.
    //
    // Committing moves rows. When a mouse press inside the editor takes the focus, the commit waits
    // until the press's click has been dispatched: rows moving between mousedown and mouseup would
    // send the click to neither control, and waiting lets the click act on the rows the user saw.
    function commitOnBlur(row: Row, input: HTMLInputElement, next: EventTarget | null) {
        if (!pressedInside) {
            void commit(row.from, input, next);
            return;
        }
        held = {
            commit: () => void commit(row.from, input, document.activeElement),
            revert: () => {
                input.value = String(row.value);
            },
        };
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
    async function commit(from: number, input: HTMLInputElement, focused: EventTarget | null) {
        const committed = commitValue(from, input);
        if (committed === null || !(focused instanceof HTMLElement)) {
            return;
        }
        await tick();
        const oldRow = focused.isConnected ? null : focused.closest('.slo-editor-row');
        const newRow = editor?.querySelector(`[data-from="${committed}"]`);
        if (oldRow && newRow) {
            rowControls(newRow)[rowControls(oldRow).indexOf(focused)]?.focus();
        }
    }

    // Returns the committed threshold in base units, or null when the value didn't change or the
    // row no longer exists: the click that held the commit back removed it, or the commit itself
    // replaced it (the browser then sends a blur from the removed input, whose `from` is stale).
    function commitValue(from: number, input: HTMLInputElement): number | null {
        const index = group.set.thresholds.findIndex(th => th.from === from);
        if (!group.units || index < 0) {
            return null;
        }
        const { conversion } = group.units;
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
        dispatch('save', {
            thresholds: withThresholdValue(group.set.thresholds, index, display, conversion),
        });
        return toBase(conversion, display);
    }

    // A value whose commit waits for this click is dropped with the other edits. Its row can keep
    // its value, and then Svelte leaves the typed text in the input, so it is put back here.
    function resetToDefaults() {
        held?.revert();
        held = null;
        dispatch('reset');
    }

    function addThreshold(units: Units) {
        dispatch('save', {
            thresholds: withAddedThreshold(group.set.thresholds, units.conversion),
        });
    }

    function removeThreshold(index: number) {
        dispatch('save', { thresholds: withoutThreshold(group.set.thresholds, index) });
    }

    // A density doesn't move rows, so unlike a threshold it can be saved on every `change`.
    function saveDensity(index: number, input: HTMLInputElement) {
        const shown = densityToCells(group.rows[index].density);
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

    function previewColor(color: string) {
        dispatch('preview', { ...group.set, color });
    }

    function saveColor(color: string) {
        dispatch('save', { color });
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
            }));
            return { label, set, units: null, rows: categoryRows };
        }
        const units = unitsOf(source.metric, set.thresholds);
        const rows = set.thresholds.map(({ from, density }) => {
            const value = toDisplay(units.conversion, from);
            return { from, name: `above ${value} ${units.suffix}`, value, density };
        });
        return { label, set, units, rows };
    }

    function unitsOf(metric: Metric, thresholds: ReadonlyArray<Threshold>): Units {
        const conversion = unitConversion(metric);
        return {
            conversion,
            suffix: unitSuffix(metric),
            step: unitStep(conversion),
            canAdd: withAddedThreshold(thresholds, conversion).length > thresholds.length,
        };
    }

    // The rows of a group share their layout, so a control's position names its role.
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

    .slo-editor-reset {
        margin-top: 8px;
    }

    .slo-editor-remove:disabled,
    .slo-editor-button:disabled {
        cursor: default;
        opacity: 0.35;
    }
</style>
