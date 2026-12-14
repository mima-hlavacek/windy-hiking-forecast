export interface PickerRow {
    id: string;
    label: string;
    value: string;
}

export function createPickerRows(container: HTMLElement): (rows: PickerRow[]) => void {
    // Touch events keep their original target for the whole gesture. Removing that target
    // would keep later movement and release events from reaching Leaflet's document listeners.
    function appendSlot() {
        const row = document.createElement('div');
        row.className = 'slo-picker-row';
        row.hidden = true;
        const label = textSpan('slo-picker-label');
        const value = textSpan('slo-picker-value');
        row.append(label, value);
        container.append(row);
        return { row, label, value };
    }

    const slots = [appendSlot(), appendSlot(), appendSlot()];

    return rows => {
        while (slots.length < rows.length) {
            slots.push(appendSlot());
        }
        for (const [index, slot] of slots.entries()) {
            const data = rows[index];
            slot.row.hidden = !data;
            slot.label.textContent = data?.label ?? '';
            slot.value.textContent = data?.value ?? '';
        }
    };
}

function textSpan(className: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = className;
    return span;
}
