<!-- A legend drop is accepted anywhere on the page, as the drop marker always shows a place: above
     the list stands for the top, below it for the bottom. Capturing keeps Windy's handlers from
     refusing the drop over the map. -->
<svelte:window on:dragover|capture={dragOverPage} on:drop|capture={dropOnPage} />

<!-- The section only intercepts control keystrokes before they reach Windy's map shortcuts. -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<section class="slo-panel" on:keydown={stopWindyShortcuts}>
    {#if stackRows.length}
        <div class="slo-legends" bind:this={legendList}>
            {#each stackRows as row, index (row.id)}
                <div
                    class="slo-legend-entry"
                    class:slo-legend-lifted={legendDrag?.lifted && legendDrag.id === row.id}
                    class:slo-drop-before={dropGap === index}
                    class:slo-drop-after={dropGap === stackRows.length &&
                        index === stackRows.length - 1}
                >
                    <DitherLegend
                        label={row.entry.name}
                        source={row.entry.source}
                        pattern={row.pattern}
                        fillsFromTop={row.fillsFromTop}
                        accumulationHours={row.source.accumulationHours}
                        {unitsRevision}
                        movable={stackRows.length > 1}
                        on:duration={event => chooseAccumulationHours(row.id, event.detail)}
                        on:dragstart={event => startLegendDrag(event, row.id)}
                        on:dragend={() => (legendDrag = null)}
                        on:click={() => toggleMoveArrows(row.id)}
                    >
                        {#if stackRows.length > 1}
                            {#each LEGEND_MOVES as move (move.step)}
                                {@const target = index + move.step}
                                <button
                                    type="button"
                                    class="slo-legend-action slo-legend-move"
                                    class:slo-legend-move-revealed={revealedMoveId === row.id}
                                    disabled={target < 0 || target >= stackRows.length}
                                    aria-label="Move {row.label} {move.direction}"
                                    on:click={() => moveLayer(row.id, target)}>{move.arrow}</button
                                >
                            {/each}
                        {/if}
                        <!-- The bottom layer has only the base map below it. -->
                        {#if index < stackRows.length - 1}
                            <button
                                type="button"
                                class="slo-legend-action slo-legend-below"
                                aria-pressed={!row.hidesBelow}
                                aria-label="Let the layers below {row.label} show through its gaps"
                                title={row.hidesBelow
                                    ? 'Gaps show the base map. Click to show the layers below instead.'
                                    : 'Gaps show the layers below. Click to show the base map instead.'}
                                on:click={() => setHidesBelow(row.id, !row.hidesBelow)}
                            >
                                <svg viewBox="0 0 16 16" aria-hidden="true">
                                    <path d="M8 2l6 3.5-6 3.5-6-3.5z" fill="currentColor" />
                                    <path
                                        d="M2 9l6 3.5 6-3.5"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="1.4"
                                        stroke-linejoin="round"
                                    />
                                </svg>
                            </button>
                        {/if}
                        <button
                            type="button"
                            class="slo-legend-action"
                            aria-haspopup="dialog"
                            aria-label="Edit colour and thresholds of {row.label}"
                            title="Colour and thresholds"
                            on:click={() => editLayer(row.id)}
                        >
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path
                                    d="M2 4.5h6m4 0h2M2 11.5h2m4 0h6"
                                    stroke="currentColor"
                                    stroke-width="1.6"
                                    stroke-linecap="round"
                                />
                                <circle cx="10" cy="4.5" r="2" fill="currentColor" />
                                <circle cx="6" cy="11.5" r="2" fill="currentColor" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            class="slo-legend-action"
                            aria-label="Remove {row.label}"
                            title="Remove layer"
                            on:click={() => removeLayer(row.id)}>×</button
                        >
                    </DitherLegend>
                    <SourcePicker
                        entry={row.entry}
                        source={row.source}
                        locked={row.locked}
                        {visibleProducts}
                        on:lock={event => setLocked(row, event.detail)}
                        on:change={event => chooseSource(row, event.detail)}
                    />
                    {#if idToNotice[row.id]}
                        <div class="slo-notice slo-layer-notice">{idToNotice[row.id]}</div>
                    {/if}
                </div>
            {/each}
        </div>
    {:else}
        <div class="slo-notice">
            {catalogue.length
                ? 'No layers added'
                : 'This Windy version offers no layer the plugin can draw'}
        </div>
    {/if}
    <div class="slo-panel-actions">
        {#if catalogue.length}
            <select
                class="slo-add-layer"
                aria-label="Layer to add"
                on:change={event => addLayer(event.currentTarget)}
            >
                <option value="" disabled selected>Add a layer</option>
                {#each alphabeticalCatalogue as entry (entry.overlay)}
                    <option value={entry.overlay}>{entry.name}</option>
                {/each}
            </select>
        {/if}
        <button
            type="button"
            class="slo-button slo-settings-button"
            aria-haspopup="dialog"
            aria-label="Settings"
            title="Settings"
            on:click={() => settingsDialog.showModal()}
        >
            <!-- The "settings" icon of Google's Material Icons, Apache License 2.0. -->
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                    fill="currentColor"
                    d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"
                />
            </svg>
        </button>
        <button
            type="button"
            class="slo-button slo-settings-button"
            aria-haspopup="dialog"
            aria-label="Examples"
            title="Examples"
            on:click={() => examplesDialog.showModal()}
        >
            ?
        </button>
    </div>
</section>

<!-- Dialog keys stay with the native modal and its controls. -->
<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<dialog
    class="slo-dialog"
    aria-labelledby="slo-layer-title"
    closedby="any"
    bind:this={layerDialog}
    use:closeOnBackdrop
    on:keydown|stopPropagation
>
    <header class="slo-dialog-header">
        <h2 id="slo-layer-title">{editedRow?.entry.name ?? ''}</h2>
        <button
            type="button"
            class="slo-button slo-dialog-done"
            on:click={() => layerDialog.close()}>Done</button
        >
    </header>
    <div class="slo-dialog-body">
        {#if editedRow}
            {@const row = editedRow}
            {#key row.id}
                <ThresholdEditor
                    entry={row.entry}
                    pattern={row.pattern}
                    fillsFromTop={row.fillsFromTop}
                    {unitsRevision}
                    on:preview={event => previewPattern(row.id, event.detail)}
                    on:save={event => savePattern(row.id, event.detail)}
                />
            {/key}
        {/if}
    </div>
</dialog>

<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<dialog
    class="slo-dialog"
    aria-labelledby="slo-examples-title"
    closedby="any"
    bind:this={examplesDialog}
    use:closeOnBackdrop
    on:keydown|stopPropagation
>
    <header class="slo-dialog-header">
        <h2 id="slo-examples-title">Documentation</h2>
        <button
            type="button"
            class="slo-button slo-dialog-done"
            on:click={() => examplesDialog.close()}>Done</button
        >
    </header>
    <div class="slo-dialog-body">
        <p class="slo-examples-intro">The best documentation is an example.</p>
        <ul class="slo-examples">
            {#each STACK_EXAMPLES as example (example.id)}
                {@const available = availableExampleIds.has(example.id)}
                <li>
                    <button
                        type="button"
                        class="slo-example"
                        disabled={!available}
                        on:click={() => applyExample(example)}
                    >
                        <strong>{example.name}</strong>
                        <span>
                            {available
                                ? example.description
                                : 'Not available in this Windy version.'}
                        </span>
                    </button>
                </li>
            {/each}
        </ul>
    </div>
</dialog>

<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<dialog
    class="slo-dialog"
    aria-labelledby="slo-settings-title"
    closedby="any"
    bind:this={settingsDialog}
    use:closeOnBackdrop
    on:keydown|stopPropagation
>
    <header class="slo-dialog-header">
        <h2 id="slo-settings-title">Settings</h2>
        <button
            type="button"
            class="slo-button slo-dialog-done"
            on:click={() => settingsDialog.close()}>Done</button
        >
    </header>
    <div class="slo-dialog-body slo-settings">
        <fieldset>
            <legend>On plugin startup</legend>
            {#each rememberOptions as option (option.key)}
                <label>
                    <input
                        type="checkbox"
                        checked={settings[option.key]}
                        on:change={event =>
                            storeSettings({
                                ...settings,
                                [option.key]: event.currentTarget.checked,
                            })}
                    />
                    {option.label}
                </label>
            {/each}
        </fieldset>
    </div>
</dialog>

<script lang="ts">
    import bcast from '@windy/broadcast';
    import { getDirFunction } from '@windy/format';
    import { getLatLonInterpolator, getLatLonInterpolatorSync } from '@windy/interpolator';
    import layers from '@windy/layers';
    import { map } from '@windy/map';
    import metrics from '@windy/metrics';
    import overlays from '@windy/overlays';
    import plugins from '@windy/plugins';
    import { createFullRenderingParams } from '@windy/renderUtils';
    import { levels } from '@windy/rootScope';
    import { register, singleclick } from '@windy/singleclick';
    import storage from '@windy/storage';
    import store from '@windy/store';
    import { wind2obj } from '@windy/utils';
    import { onDestroy, onMount } from 'svelte';

    import { DEFAULT_ACCUMULATION_HOURS } from './accumulation';
    import {
        baseSource,
        buildCatalogue,
        effectiveSource,
        particleSource,
        sourceSuffix,
        toWeatherParams,
    } from './catalogue';
    import DitherLegend from './DitherLegend.svelte';
    import DitherStackLayer, { fillsFromTop } from './DitherStackLayer';
    import { sameSource } from './layerSource';
    import { createPickerRows } from './pickerRows';
    import { STACK_EXAMPLES, withExample } from './examples';
    import config from './pluginConfig';
    import { mayReclaimHighPriority, openListenerAt } from './singleclickSlots';
    import {
        SETTINGS_KEY,
        parseSettings,
        resolvePattern,
        startupLayers,
        withAddedLayer,
        withLayer,
        withMovedLayer,
    } from './settings';
    import SourcePicker from './SourcePicker.svelte';
    import ThresholdEditor from './ThresholdEditor.svelte';

    import type { Layers } from '@windy/Layer';
    import type {
        CoordsInterpolationFun,
        InterpolatorPossibleReturns,
        RGBNumValues,
    } from '@windy/d.ts.files/interpolatorTypes.d';
    import type { FullRenderParameters, LatLon, WeatherParameters } from '@windy/interfaces.d';
    import type { PluginIdent } from '@windy/Plugin';
    import type { SingleClickParams } from '@windy/d.ts.files/singleclick.d';
    import type { CatalogueEntry, OverlayId } from './catalogue';
    import type { StackExample } from './examples';
    import type { LayerNotice } from './DitherStackLayer';
    import type { ForecastSource, LayerSource, ProductId } from './layerSource';
    import type { PickerRow } from './pickerRows';
    import type { PatternOverride, SavedLayer, StoredSettings } from './settings';
    import type { PatternSet } from './thresholds';

    type PickerSourceId = PickerRow['id'];

    // One picker row: its label is known at once, its value is sampled asynchronously.
    interface PickerSource {
        id: PickerSourceId;
        label: string;
        sample: (latLon: LatLon, abort: AbortController) => Promise<string>;
    }

    interface StackRow {
        id: string;
        entry: CatalogueEntry;
        source: ForecastSource;
        pattern: PatternSet;
        label: string;
        locked: boolean;
        hidesBelow: boolean;
        fillsFromTop: boolean;
    }

    // A legend entry dragged by its title.
    interface LegendDrag {
        id: string;
        // Whether the entry left behind is faded. Set after the browser has taken the drag image.
        lifted: boolean;
        // The entry the layer would be dropped before, the entry count standing for the end; null
        // until the drag moves over the page.
        gap: number | null;
    }

    // The interpolator answers from tiles loaded for the view, so a point outside it may never get a
    // value.
    const PICKER_TIMEOUT_MS = 3000;

    const DRAG_UPDATE_INTERVAL_MS = 100;

    const LEGEND_MOVES = [
        { step: -1, arrow: '↑', direction: 'up' },
        { step: 1, arrow: '↓', direction: 'down' },
    ] as const;

    // Firefox starts a drag only once it carries data. A private type keeps the drag from dropping
    // the layer id as text into Windy's fields.
    const LEGEND_DRAG_TYPE = 'application/x-second-layer-overlay-layer';

    const { name } = config;
    const catalogue = buildCatalogue();
    const overlayToEntry = new Map<string, CatalogueEntry>(
        catalogue.map(entry => [entry.overlay, entry]),
    );
    const fallbackOverlay = catalogue.at(0)?.overlay;
    // The names are translated into the language Windy loaded, so they sort by its rules.
    const nameCollator = new Intl.Collator(store.get('usedLang'));
    const alphabeticalCatalogue = [...catalogue].sort((a, b) =>
        nameCollator.compare(a.name, b.name),
    );
    const rememberOptions = [
        { key: 'rememberStack', label: 'Remember last layer stack' },
        { key: 'rememberBaseLayer', label: 'Remember last base layer' },
    ] as const;
    let settings = loadSettings();
    const startup = startupLayers(settings, fallbackOverlay);
    const availableExampleIds = new Set(
        STACK_EXAMPLES.filter(example => exampleStack(example) !== null).map(({ id }) => id),
    );
    settings = { ...settings, stack: startup.stack };

    const stackLayer = new DitherStackLayer();
    let displayedBase = getCurrentWeatherParams();
    let idToPreview: Record<string, PatternSet> = {};
    let idToNotice: Partial<Record<string, LayerNotice | null>> = {};
    let visibleProducts: ProductId[] = store.get('visibleProducts');
    let unitsRevision = 0;
    let layerDialog: HTMLDialogElement;
    let settingsDialog: HTMLDialogElement;
    let examplesDialog: HTMLDialogElement;
    // Kept after the dialog closes, so that the editor stays mounted while its inputs commit on
    // blur.
    let editedLayerId: string | null = null;
    let legendList: HTMLElement;
    let legendDrag: LegendDrag | null = null;
    // The legend whose move arrows a click on its title revealed. Touch screens always show them.
    let revealedMoveId: string | null = null;
    let isMounted = false;

    $: stackRows = rowsFor(settings, displayedBase, idToPreview);
    $: editedRow = stackRows.find(row => row.id === editedLayerId);
    $: dropGap = legendDrag && changesOrder(legendDrag) ? legendDrag.gap : null;

    let marker: L.Marker | null = null;
    let pickerRows: PickerRow[] = [];
    let renderPickerRows: ((rows: PickerRow[]) => void) | null = null;
    let pickerRequestId = 0;
    let pickerAbort: AbortController | null = null;
    let cachedInterpolator: CoordsInterpolationFun | null = null;
    let dragThrottleTimer: number | null = null;
    let pendingDragLatLon: LatLon | null = null;

    export const onopen = (location?: LatLon) => {
        if (location && typeof location === 'object' && 'lat' in location) {
            showPickerData(location);
        }
    };

    onMount(() => {
        isMounted = true;
        if (startup.baseOverlay) {
            store.set('overlay', startup.baseOverlay);
        }
        stackLayer.addTo(map);
        rememberBaseOverlay();

        singleclick.on(name, handleMapClick);
        bcast.on('pluginClosed', reclaimHighPriority);
        bcast.on('redrawFinished', handleRedrawFinished);
        bcast.on('metricChanged', handleMetricChanged);
        store.on('numDirection', refreshOpenPicker);
        store.on('particlesAnim', refreshOpenPicker);
        store.on('mapCoords', handleMapMoved);
        store.on('visibleProducts', handleVisibleProducts);
        store.on('overlay', rememberBaseOverlay);
        window.addEventListener('online', handleOnline);

        syncStack(getCurrentWeatherParams());
    });

    onDestroy(() => {
        isMounted = false;
        pickerAbort?.abort();
        pickerAbort = null;
        singleclick.off(name, handleMapClick);
        bcast.off('pluginClosed', reclaimHighPriority);
        bcast.off('redrawFinished', handleRedrawFinished);
        bcast.off('metricChanged', handleMetricChanged);
        store.off('numDirection', refreshOpenPicker);
        store.off('particlesAnim', refreshOpenPicker);
        store.off('mapCoords', handleMapMoved);
        store.off('visibleProducts', handleVisibleProducts);
        store.off('overlay', rememberBaseOverlay);
        window.removeEventListener('online', handleOnline);
        hideMarker();
        stackLayer.remove();
    });

    function rememberBaseOverlay() {
        const baseOverlay = store.get('overlay');
        if (baseOverlay !== settings.baseOverlay) {
            storeSettings({ ...settings, baseOverlay });
        }
    }

    // The select returns to its placeholder, so that choosing the same layer again adds a copy.
    function addLayer(select: HTMLSelectElement) {
        const entry = overlayToEntry.get(select.value);
        select.value = '';
        if (!entry) {
            return;
        }
        updateStack(withAddedLayer(settings, entry.overlay));
    }

    function editLayer(id: string) {
        editedLayerId = id;
        layerDialog.showModal();
    }

    // The title is the drag source, but the drag image shows the whole entry, held where the
    // pointer grabbed it.
    function startLegendDrag(event: DragEvent, id: string) {
        const entry = (event.currentTarget as HTMLElement).closest<HTMLElement>(
            '.slo-legend-entry',
        );
        if (!event.dataTransfer || !entry) {
            event.preventDefault();
            return;
        }
        const { left, top } = entry.getBoundingClientRect();
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(LEGEND_DRAG_TYPE, id);
        event.dataTransfer.setDragImage(entry, event.clientX - left, event.clientY - top);
        legendDrag = { id, lifted: false, gap: null };
        // Svelte applies state changes before the browser takes the drag image, which would then
        // be faded too.
        setTimeout(() => {
            if (legendDrag?.id === id) {
                legendDrag = { ...legendDrag, lifted: true };
            }
        });
    }

    function dragOverPage(event: DragEvent) {
        if (!legendDrag || !event.dataTransfer) {
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const entries = Array.from(legendList.querySelectorAll('.slo-legend-entry'));
        const gap = entries.filter(entry => {
            const { top, height } = entry.getBoundingClientRect();
            return top + height / 2 < event.clientY;
        }).length;
        if (gap !== legendDrag.gap) {
            legendDrag = { ...legendDrag, gap };
        }
    }

    function dropOnPage(event: DragEvent) {
        if (!legendDrag) {
            return;
        }
        event.preventDefault();
        if (dropGap !== null) {
            const { id } = legendDrag;
            moveLayer(id, dropGap > settings.stack.indexOf(id) ? dropGap - 1 : dropGap);
        }
        legendDrag = null;
    }

    // The gaps right above and below the dragged entry leave it where it is.
    function changesOrder({ id, gap }: LegendDrag): boolean {
        const index = settings.stack.indexOf(id);
        return gap !== null && gap !== index && gap !== index + 1;
    }

    function toggleMoveArrows(id: string) {
        revealedMoveId = revealedMoveId === id ? null : id;
    }

    function moveLayer(id: string, index: number) {
        const next = withMovedLayer(settings, id, index);
        storeSettings(next);
        // The rows, not the stored stack, which can name layers this Windy version lacks: the
        // dither parity counts the same layers as the legends.
        stackLayer.setOrder(rowsFor(next, displayedBase, idToPreview).map(row => row.id));
        refreshOpenPicker();
    }

    function removeLayer(id: string) {
        clearPreview(id);
        delete idToNotice[id];
        idToNotice = { ...idToNotice };
        updateStack({ ...settings, stack: settings.stack.filter(layerId => layerId !== id) });
    }

    function setLocked(row: StackRow, locked: boolean) {
        const { product, level } = row.source;
        updateStack(
            withLayer(settings, row.id, { source: locked ? undefined : { product, level } }),
        );
    }

    function chooseSource(row: StackRow, requested: LayerSource) {
        const source = effectiveSource(row.entry, getCurrentWeatherParams(), requested);
        updateStack(withLayer(settings, row.id, { source }));
    }

    // Hiding is the default, so only a layer that lets the ones below through stores the choice.
    // The settings don't decide whether an example is available, only Windy's layers do.
    function exampleStack(example: StackExample): StoredSettings | null {
        const entryFor = (overlay: OverlayId) => overlayToEntry.get(overlay);
        return withExample(settings, example, entryFor, isWindyOverlay);
    }

    // The base overlay is set after the stack, so that the redraw it triggers syncs the new stack.
    function applyExample(example: StackExample) {
        const next = exampleStack(example);
        if (!next?.baseOverlay) {
            return;
        }
        idToPreview = {};
        updateStack(next);
        store.set('overlay', next.baseOverlay);
        examplesDialog.close();
    }

    function isWindyOverlay(overlay: string): boolean {
        return Object.hasOwn(overlays, overlay);
    }

    function setHidesBelow(id: string, hidesBelow: boolean) {
        updateStack(withLayer(settings, id, { hidesBelow: hidesBelow ? undefined : false }));
    }

    function chooseAccumulationHours(id: string, accumulationHours: number) {
        updateStack(withLayer(settings, id, { accumulationHours }));
    }

    function previewPattern(id: string, pattern: PatternSet) {
        idToPreview = { ...idToPreview, [id]: pattern };
        syncStack(getCurrentWeatherParams());
    }

    function savePattern(id: string, override: PatternOverride) {
        clearPreview(id);
        updateStack(
            withLayer(settings, id, {
                pattern: { ...settings.idToLayer[id].pattern, ...override },
            }),
        );
    }

    function clearPreview(id: string) {
        if (Object.hasOwn(idToPreview, id)) {
            delete idToPreview[id];
            idToPreview = { ...idToPreview };
        }
    }

    function updateStack(next: StoredSettings) {
        storeSettings(next);
        syncStack(getCurrentWeatherParams());
        refreshOpenPicker();
    }

    function closeOnBackdrop(dialog: HTMLDialogElement) {
        if ('closedBy' in HTMLDialogElement.prototype) {
            return undefined;
        }
        let startedOnBackdrop = false;

        // Native dialogs retarget backdrop events to the dialog itself. Check both endpoints
        // so dragging from a control to the backdrop leaves the editor open.
        function isBackdrop(event: MouseEvent): boolean {
            if (event.target !== dialog) {
                return false;
            }
            const { left, right, top, bottom } = dialog.getBoundingClientRect();
            return (
                event.clientX < left ||
                event.clientX >= right ||
                event.clientY < top ||
                event.clientY >= bottom
            );
        }

        function start(event: PointerEvent) {
            startedOnBackdrop = event.isPrimary && event.button === 0 && isBackdrop(event);
        }

        function dismiss(event: MouseEvent) {
            if (startedOnBackdrop && isBackdrop(event)) {
                dialog.close();
            }
            startedOnBackdrop = false;
        }

        dialog.addEventListener('pointerdown', start);
        dialog.addEventListener('click', dismiss);
        return {
            destroy() {
                dialog.removeEventListener('pointerdown', start);
                dialog.removeEventListener('click', dismiss);
            },
        };
    }

    // Windy's keyboard shortcuts also fire while a plugin control has the focus, and take over the
    // key: the arrows change the time or the overlay, '+' and '-' zoom, 'f' opens the search and
    // space plays the timeline. So the keys a focused control uses are kept from Windy: all of them
    // in inputs (sliders included) and selects, space and Enter on buttons. The others reach Windy,
    // whose shortcuts thus keep working while a clicked button keeps the focus. Escape is left to
    // Windy.
    function stopWindyShortcuts(event: KeyboardEvent) {
        if (event.key !== 'Escape' && controlUsesKey(event.target, event.key)) {
            event.stopPropagation();
        }
    }

    function controlUsesKey(target: EventTarget | null, key: string): boolean {
        if (
            target instanceof HTMLInputElement ||
            target instanceof HTMLSelectElement ||
            target instanceof HTMLTextAreaElement
        ) {
            return true;
        }
        return (
            (target instanceof HTMLButtonElement ||
                (target instanceof HTMLElement && target.tagName === 'SUMMARY')) &&
            (key === ' ' || key === 'Enter')
        );
    }

    function handleRedrawFinished(params: WeatherParameters | FullRenderParameters) {
        // The base overlay may have changed, and with it the renderer owning the interpolator.
        cachedInterpolator = null;
        syncStack(toWeatherParams(params));
    }

    function handleMetricChanged() {
        unitsRevision += 1;
        refreshOpenPicker();
    }

    // A move can change the model Windy chooses for a locked entry without redrawing the base.
    function handleMapMoved() {
        const base = getCurrentWeatherParams();
        if (
            stackRows.some(
                row =>
                    !sameSource(
                        row.source,
                        layerForecastSource(row.entry, base, settings.idToLayer[row.id]),
                    ) || idToNotice[row.id] === 'Could not load this layer',
            )
        ) {
            syncStack(base);
        }
    }

    function handleOnline() {
        if (stackRows.some(row => idToNotice[row.id] === 'Could not load this layer')) {
            syncStack(getCurrentWeatherParams());
        }
    }

    function handleVisibleProducts() {
        visibleProducts = store.get('visibleProducts');
    }

    function syncStack(base: WeatherParameters) {
        displayedBase = base;
        if (!isMounted) {
            return;
        }
        const rows = rowsFor(settings, base, idToPreview);
        const timestamp = store.get('timestamp');
        stackLayer.setOrder(rows.map(row => row.id));
        for (const row of rows) {
            void syncRow(row, base, timestamp);
        }
    }

    async function syncRow(row: StackRow, base: WeatherParameters, timestamp: number) {
        const notice = await stackLayer.sync(
            row.id,
            row.entry,
            row.source,
            row.pattern,
            row.hidesBelow,
            base,
            timestamp,
        );
        if (notice !== undefined && isMounted) {
            if (idToNotice[row.id] !== notice) {
                idToNotice = { ...idToNotice, [row.id]: notice };
            }
            refreshOpenPicker();
        }
    }

    function rowsFor(
        current: StoredSettings,
        base: WeatherParameters,
        previews: Record<string, PatternSet>,
    ): StackRow[] {
        const baseLayerSource = baseSource(base);
        const available = current.stack.flatMap(id => {
            const layer = current.idToLayer[id];
            const entry = overlayToEntry.get(layer.overlay);
            if (!entry) {
                return [];
            }
            const source = layerForecastSource(entry, base, layer);
            return [
                {
                    id,
                    entry,
                    source,
                    label: entry.name + sourceSuffix(source, baseLayerSource),
                    pattern: previews[id] ?? resolvePattern(entry, layer.pattern),
                    locked: layer.source === undefined,
                    hidesBelow: layer.hidesBelow ?? true,
                },
            ];
        });
        return available.map((row, index) => ({ ...row, fillsFromTop: fillsFromTop(index) }));
    }

    function layerForecastSource(
        entry: CatalogueEntry,
        base: WeatherParameters,
        { source, accumulationHours }: SavedLayer,
    ): ForecastSource {
        return {
            ...effectiveSource(entry, base, source),
            accumulationHours: entry.accumulates
                ? (accumulationHours ?? DEFAULT_ACCUMULATION_HOURS)
                : undefined,
        };
    }

    function getCurrentWeatherParams(): WeatherParameters {
        return {
            acRange: store.get('acRange'),
            levelsRange: store.get('levelsRange'),
            isolinesType: store.get('isolinesType'),
            isolinesOn: store.get('isolinesOn'),
            level: store.get('level'),
            overlay: store.get('overlay'),
            product: store.get('product'),
        };
    }

    function loadSettings(): StoredSettings {
        let raw: unknown = null;
        try {
            raw = storage.get(SETTINGS_KEY);
        } catch (error) {
            // Unparseable stored data must not keep the plugin from starting.
            console.warn('Second Layer Overlay: ignoring unreadable stored settings', error);
        }
        return parseSettings(
            raw,
            overlay => overlayToEntry.get(overlay),
            levels,
            isWindyOverlay,
            fallbackOverlay,
        );
    }

    function storeSettings(next: StoredSettings) {
        settings = next;
        try {
            storage.put(SETTINGS_KEY, next);
        } catch (error) {
            console.warn('Second Layer Overlay: could not save settings', error);
        }
    }

    // The plugin stands in for Windy's weather picker, which yields to a map layer listening at low
    // priority, as the flight tracker does for its planes. An external plugin can only listen at
    // high priority, ahead of such a layer, so it hands the layer its clicks.
    function handleMapClick(click: SingleClickParams) {
        const layerListener = openListenerAt(Object.values(plugins), 'low', name);
        if (layerListener) {
            singleclick.emit(layerListener, click);
        } else {
            showPickerData(click);
        }
    }

    function reclaimHighPriority() {
        if (mayReclaimHighPriority(Object.values(plugins), name)) {
            // Windy registers an external plugin under its name, which its types leave out.
            register(name as PluginIdent, 'high');
        }
    }

    function showPickerData(latLon: LatLon) {
        ensureMarker(latLon.lat, latLon.lon);
        updatePicker(latLon);
    }

    function refreshOpenPicker() {
        if (!marker) {
            return;
        }
        const { lat, lng } = marker.getLatLng();
        updatePicker({ lat, lon: lng });
    }

    // While the marker is dragged, a row keeps its value until the new one arrives, so the rows
    // don't flicker; its label must match too, as after an overlay change the old value would be
    // misleading. Every other update starts from '-': after a change of time, units or source the
    // old values are wrong, and a row that can't be sampled would keep showing them.
    function updatePicker(latLon: LatLon, keepValues = false) {
        const requestId = ++pickerRequestId;
        pickerAbort?.abort();
        const abort = new AbortController();
        pickerAbort = abort;
        const timeout = window.setTimeout(() => abort.abort(), PICKER_TIMEOUT_MS);

        const sources = pickerSources(getCurrentWeatherParams());
        const previousRows = keepValues ? pickerRows : [];
        pickerRows = sources.map(({ id, label }) => ({
            id,
            label,
            value: previousRows.find(row => row.id === id && row.label === label)?.value ?? '-',
        }));
        renderPickerRows?.(pickerRows);

        // Each row shows its value as soon as it has one, so a slow source doesn't hold up the
        // others.
        const samples = sources.map((source, index) =>
            sampleRow(source, latLon, abort).then(value => {
                if (isMounted && requestId === pickerRequestId) {
                    pickerRows = pickerRows.map((row, i) =>
                        i === index ? { ...row, value } : row,
                    );
                    renderPickerRows?.(pickerRows);
                }
            }),
        );
        void Promise.all(samples).then(() => window.clearTimeout(timeout));
    }

    async function sampleRow(
        { label, sample }: PickerSource,
        latLon: LatLon,
        abort: AbortController,
    ): Promise<string> {
        try {
            return await sample(latLon, abort);
        } catch (error) {
            console.warn(`Second Layer Overlay: no picker value for ${label}`, error);
            return '-';
        }
    }

    function pickerSources(base: WeatherParameters): PickerSource[] {
        const baseOverlay = base.overlay as OverlayId;
        const baseLayerSource = baseSource(base);
        const seen = [{ overlay: baseOverlay, source: baseLayerSource }];
        const sources: PickerSource[] = [
            {
                id: 'base',
                label:
                    overlays[baseOverlay].getName() +
                    sourceSuffix(baseLayerSource, baseLayerSource),
                sample: (latLon, abort) => sampleBase(baseOverlay, latLon, abort),
            },
        ];
        for (const row of rowsFor(settings, base, idToPreview)) {
            const { overlay } = row.entry;
            if (
                seen.some(item => item.overlay === overlay && sameSource(item.source, row.source))
            ) {
                continue;
            }
            seen.push({ overlay, source: row.source });
            sources.push({
                id: `dithered:${row.id}`,
                label: row.label,
                sample: (latLon, abort) => sampleDithered(row, latLon, abort),
            });
        }
        const windLayer = windParticleLayer(baseOverlay);
        if (windLayer && store.get('particlesAnim') !== 'off') {
            const windSource = particleSource(windLayer, base);
            if (
                !seen.some(item => item.overlay === 'wind' && sameSource(item.source, windSource))
            ) {
                sources.push({
                    id: 'particles',
                    label: overlays.wind.getName(),
                    sample: (latLon, abort) => sampleWind(windLayer, latLon, abort),
                });
            }
        }
        return sources;
    }

    async function sampleBase(
        base: OverlayId,
        latLon: LatLon,
        abort: AbortController,
    ): Promise<string> {
        const values = await interpolate(latLon, abort);
        return Array.isArray(values) ? pickerText(base, values) : '-';
    }

    async function sampleDithered(
        row: StackRow,
        latLon: LatLon,
        abort: AbortController,
    ): Promise<string> {
        const rendered = stackLayer.visibleSource(row.id);
        if (!rendered || !sameSource(rendered.source, row.source)) {
            return '-';
        }
        const values = await rendered.sampleAt(latLon, abort);
        if (!values) {
            return '-';
        }
        // Windy's combined clouds picker also prints precipitation. Cloud cover has its own row.
        return row.entry.overlay === 'clouds'
            ? Number.isFinite(values[0])
                ? metrics.clouds.convertValue(values[0], ' ')
                : '-'
            : pickerText(row.entry.overlay, values);
    }

    async function sampleWind(
        particleLayer: Layers,
        latLon: LatLon,
        abort: AbortController,
    ): Promise<string> {
        // The particle layer's own params give exactly the wind tiles the particles have loaded.
        const params = await createFullRenderingParams(
            particleLayer,
            getCurrentWeatherParams(),
            store.get('timestamp'),
        );
        const values = await interpolate(latLon, abort, params);
        if (!Array.isArray(values) || !Number.isFinite(values[0]) || !Number.isFinite(values[1])) {
            return '-';
        }
        const { wind, dir } = wind2obj(values);
        return `${metrics.wind.convertValue(wind, ' ')} ${getDirFunction()(dir)}`;
    }

    function windParticleLayer(base: OverlayId): Layers | undefined {
        return (overlays[base].layers ?? []).find(
            id =>
                layers[id].renderer === 'particles' &&
                layers[id].renderParams?.particlesIdent === 'wind',
        );
    }

    // Resolves null once aborted.
    async function interpolate(
        latLon: LatLon,
        abort: AbortController,
        params?: FullRenderParameters,
    ): Promise<InterpolatorPossibleReturns> {
        const interpolator = await ensureInterpolator();
        return interpolator ? interpolator(latLon, abort, params) : null;
    }

    // The open renderer's interpolator. Client 52 creates it synchronously and throws while the
    // renderer isn't initialized yet; earlier clients only offer the asynchronous getter.
    async function ensureInterpolator(): Promise<CoordsInterpolationFun | null> {
        if (!cachedInterpolator) {
            try {
                cachedInterpolator = getLatLonInterpolatorSync
                    ? getLatLonInterpolatorSync()
                    : await getLatLonInterpolator();
            } catch {
                cachedInterpolator = null;
            }
        }
        return cachedInterpolator;
    }

    // The overlay's own picker text for decoded values, in the user's units.
    function pickerText(overlay: OverlayId, values: RGBNumValues): string {
        if (!values.every(Number.isFinite)) {
            return '-';
        }
        const html = overlays[overlay].createPickerHTML(values, getDirFunction());
        return pickerHtmlToText(html) || '-';
    }

    // textContent would glue the value, direction and subtext together ("14 kt"W"). The HTML is
    // parsed into a document of its own, which neither loads resources nor runs handlers.
    function pickerHtmlToText(html: string): string {
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        // The direction arrow is an icon-font glyph that reads as '"'.
        parsed.querySelectorAll('.iconfont').forEach(icon => icon.remove());
        const walker = parsed.createTreeWalker(parsed.body, NodeFilter.SHOW_TEXT);
        const parts: string[] = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (text) {
                parts.push(text);
            }
        }
        return parts.join(' ');
    }

    const flagIcon = new L.DivIcon({
        className: 'slo-picker',
        html: `
            <div class="slo-picker-line"></div>
            <div class="slo-picker-flag">
                <div class="slo-picker-rows" data-ref="rows"></div>
                <button
                    type="button"
                    class="slo-picker-detail"
                    data-ref="detail"
                    title="Forecast for this location"
                >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path
                            d="M6 9l6 6 6-6"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="3"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        />
                    </svg>
                </button>
                <button type="button" class="slo-picker-close" data-ref="close" title="Close">
                    ×
                </button>
            </div>
        `,
        iconSize: [0, 125],
        iconAnchor: [0, 125],
    });

    function ensureMarker(lat: number, lon: number): L.Marker {
        if (marker) {
            marker.setLatLng([lat, lon]);
            return marker;
        }

        const newMarker = L.marker([lat, lon], {
            icon: flagIcon,
            zIndexOffset: 800,
            draggable: true,
        }).addTo(map);

        newMarker.on('drag', () => {
            const position = newMarker.getLatLng();
            scheduleDragUpdate(position.lat, position.lng);
        });
        newMarker.on('dragend', () => {
            clearPendingDragUpdate();
            const position = newMarker.getLatLng();
            updatePicker({ lat: position.lat, lon: position.lng }, true);
        });

        const el = newMarker.getElement();
        const rowsEl = el?.querySelector<HTMLElement>('[data-ref="rows"]');
        renderPickerRows = rowsEl ? createPickerRows(rowsEl) : null;
        const closeBtn = el?.querySelector<HTMLButtonElement>('[data-ref="close"]');
        for (const eventName of ['pointerdown', 'mousedown', 'touchstart']) {
            closeBtn?.addEventListener(eventName, e => e.stopPropagation());
        }
        closeBtn?.addEventListener('keydown', stopWindyShortcuts);
        closeBtn?.addEventListener('click', e => {
            e.stopPropagation();
            hideMarker();
        });

        const detailBtn = el?.querySelector<HTMLButtonElement>('[data-ref="detail"]');
        for (const eventName of ['pointerdown', 'mousedown', 'touchstart']) {
            detailBtn?.addEventListener(eventName, e => e.stopPropagation());
        }
        detailBtn?.addEventListener('keydown', stopWindyShortcuts);
        detailBtn?.addEventListener('click', e => {
            e.stopPropagation();
            const { lat: la, lng: ln } = newMarker.getLatLng();
            bcast.emit('rqstOpen', 'detail', { lat: la, lon: ln });
            hideMarker();
        });

        marker = newMarker;
        return newMarker;
    }

    function hideMarker() {
        clearPendingDragUpdate();
        if (marker) {
            if (map.hasLayer(marker)) {
                marker.remove();
            }
            marker = null;
        }
        pickerRows = [];
        renderPickerRows = null;
    }

    function scheduleDragUpdate(lat: number, lon: number) {
        pendingDragLatLon = { lat, lon };
        if (dragThrottleTimer != null) {
            return;
        }
        dragThrottleTimer = window.setTimeout(() => {
            dragThrottleTimer = null;
            const next = pendingDragLatLon;
            pendingDragLatLon = null;
            if (next && marker) {
                updatePicker(next, true);
            }
        }, DRAG_UPDATE_INTERVAL_MS);
    }

    function clearPendingDragUpdate() {
        if (dragThrottleTimer != null) {
            clearTimeout(dragThrottleTimer);
            dragThrottleTimer = null;
        }
        pendingDragLatLon = null;
    }
</script>

<style lang="less">
    :global(#plugin-windy-plugin-second-layer-overlay:not(.plugin-mobile-bottom-small)) {
        max-height: min(440px, 52dvh) !important;
    }

    .slo-panel {
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        max-height: min(420px, 49dvh);
        padding-block: 4px;
    }

    /* Windy's desktop pane pads its content itself, its small mobile pane does not. */
    :global(.plugin-mobile-bottom-small) .slo-panel {
        max-height: min(188px, 36dvh);
        padding-inline: 12px;
    }

    /* The padding keeps focus rings and the drop markers of the outer entries unclipped. */
    .slo-legends {
        min-height: 0;
        overflow: auto;
        overscroll-behavior: contain;
        padding: 4px 5px;
        margin: -4px -5px 0;
    }

    .slo-legend-entry {
        position: relative;
        border-radius: 4px;
    }

    .slo-legend-entry + .slo-legend-entry {
        margin-top: 6px;
    }

    .slo-legend-lifted {
        opacity: 0.4;
    }

    .slo-drop-before::before,
    .slo-drop-after::after {
        position: absolute;
        inset-inline: 0;
        height: 2px;
        border-radius: 1px;
        background: #d49500;
        content: '';
    }

    .slo-drop-before::before {
        top: -4px;
    }

    .slo-drop-after::after {
        bottom: -4px;
    }

    .slo-legend-action {
        display: flex;
        flex: none;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        padding: 0;
        border: none;
        border-radius: 3px;
        background: rgba(255, 255, 255, 0.1);
        color: inherit;
        font-size: 13px;
        line-height: 1;
        cursor: pointer;

        svg {
            width: 12px;
            height: 12px;
        }
    }

    /* Windy's small mobile pane is used by touch, so the controls match its 24px drag handle. */
    :global(.plugin-mobile-bottom-small) .slo-legend-action {
        width: 24px;
        height: 24px;
        font-size: 17px;

        svg {
            width: 16px;
            height: 16px;
        }
    }

    /* Lit while the layers below show through, which departs from the default. */
    .slo-legend-below[aria-pressed='true'] {
        background: rgba(255, 255, 255, 0.35);
    }

    /* A built-in drag needs a mouse, so touch screens, which may lack it, always show the
       arrows. */
    .slo-legend-move:not(.slo-legend-move-revealed) {
        display: none;
    }

    @media (pointer: coarse) {
        .slo-legend-move:not(.slo-legend-move-revealed) {
            display: flex;
        }
    }

    .slo-legend-action:disabled {
        opacity: 0.35;
        cursor: default;
    }

    .slo-settings-button {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        padding: 0;

        svg {
            width: 14px;
            height: 14px;
        }
    }

    .slo-panel-actions {
        display: flex;
        flex-shrink: 0;
        gap: 6px;
        font-size: 11px;
    }

    .slo-add-layer {
        flex: 1;
        min-width: 0;
        height: 22px;
        padding: 0 4px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.25);
        color: inherit;
        font: inherit;
        color-scheme: dark;
        cursor: pointer;
    }

    /* In Windy's small mobile pane the action bar matches the 24px layer rows, for touch. */
    :global(.plugin-mobile-bottom-small) {
        .slo-add-layer {
            height: 24px;
        }

        .slo-settings-button {
            width: 24px;
            height: 24px;
            font-size: 15px;

            svg {
                width: 16px;
                height: 16px;
            }
        }
    }

    .slo-button {
        flex-shrink: 0;
        padding: 2px 6px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.1);
        color: inherit;
        font: inherit;
        cursor: pointer;
    }

    .slo-button:disabled {
        opacity: 0.4;
        cursor: default;
    }

    .slo-notice {
        margin-bottom: 6px;
        font-size: 11px;
        color: #f2c94c;
    }

    .slo-layer-notice {
        margin-top: 4px;
    }

    .slo-dialog {
        position: fixed;
        inset: 0;
        box-sizing: border-box;
        width: min(420px, calc(100% - 24px));
        max-width: none;
        max-height: calc(100dvh - 24px);
        margin: auto;
        padding: 0;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 10px;
        background: #292929;
        color: #fff;
        color-scheme: dark;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
    }

    .slo-dialog[open] {
        display: flex;
        flex-direction: column;
    }

    .slo-dialog::backdrop {
        background: rgba(0, 0, 0, 0.42);
    }

    .slo-dialog-header {
        display: flex;
        flex-shrink: 0;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 10px 16px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.15);
    }

    .slo-dialog-header h2 {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
    }

    .slo-dialog-done {
        min-height: 32px;
        padding-inline: 12px;
    }

    .slo-dialog-body {
        min-height: 0;
        padding: 12px 16px;
        overflow: auto;
        overscroll-behavior: contain;
    }

    .slo-examples-intro {
        margin: 0 0 8px;
        font-size: 12px;
        opacity: 0.8;
    }

    .slo-examples {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin: 0;
        padding: 0;
        list-style: none;
    }

    .slo-example {
        display: flex;
        flex-direction: column;
        gap: 2px;
        width: 100%;
        padding: 8px 10px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.06);
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;

        &:hover:not(:disabled) {
            background: rgba(255, 255, 255, 0.12);
        }

        &:disabled {
            cursor: default;
            opacity: 0.5;
        }

        span {
            font-size: 12px;
            opacity: 0.8;
        }
    }

    .slo-settings fieldset {
        margin: 0;
        padding: 0;
        border: 0;
    }

    .slo-settings legend {
        margin-bottom: 2px;
        padding: 0;
        font-weight: 600;
    }

    .slo-settings label {
        display: flex;
        align-items: center;
        gap: 8px;
        padding-block: 6px;
    }

    :global(.slo-picker) {
        cursor: move;
        font-size: 11px;
        letter-spacing: 0.5px;
        touch-action: none;
        user-select: none;
    }

    :global(.slo-picker-line) {
        position: relative;
        border-left: 2px solid #404040c7;
        height: 125px;
        cursor: move;
    }

    :global(.slo-picker-line::after) {
        display: block;
        position: absolute;
        left: -5px;
        top: 120.5px;
        background-color: white;
        width: 8px;
        height: 8px;
        border-radius: 4px;
        content: '';
    }

    :global(.slo-picker-flag) {
        position: absolute;
        left: 2px;
        top: 0;
        cursor: move;
        white-space: nowrap;
        min-width: 160px;
        color: white;
        background: #404040c7;
        border-top-right-radius: 10px;
        border-bottom-right-radius: 10px;
        padding: 6px 30px 6px 10px;
        box-shadow: 0 0 4px 0 black;
    }

    :global(.slo-picker-rows) {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    :global(.slo-picker-row) {
        display: flex;
        justify-content: space-between;
        gap: 12px;
    }

    :global(.slo-picker-row[hidden]) {
        display: none;
    }

    :global(.slo-picker-label) {
        opacity: 0.7;
    }

    :global(.slo-picker-value) {
        font-weight: bold;
    }

    :global(.slo-picker-close),
    :global(.slo-picker-detail) {
        position: absolute;
        padding: 0;
        border: none;
        color: white;
        font: inherit;
        cursor: pointer;
        box-shadow: 0 0 4px 0 black;
    }

    :global(.slo-picker-close) {
        top: -10px;
        left: calc(100% + 8px);
        width: 20px;
        height: 20px;
        line-height: 18px;
        text-align: center;
        border-radius: 4px;
        background: #404040c7;
        font-size: 16px;
    }

    :global(.slo-picker-detail) {
        left: 100%;
        bottom: 0;
        margin-left: -18px;
        width: 25px;
        height: 25px;
        border-radius: 7px;
        background: #d49500;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    :global(.slo-picker-detail svg) {
        width: 18px;
        height: 18px;
        display: block;
    }
</style>
