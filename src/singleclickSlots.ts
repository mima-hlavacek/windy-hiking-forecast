import type { ListeningPriority } from '@windy/d.ts.files/singleclick.d';
import type { PluginIdent } from '@windy/Plugin';
import type { ExternalPluginIdent } from '@windy/types.d';

// Windy hands a map click to a single listener: the plugin holding the high-priority slot, else
// the map layer holding the low-priority one (the flight tracker, CAP alerts, …), else its weather
// picker. Windy keeps the slot holders private, so they are inferred from its plugin registry.

export type ListenerIdent = PluginIdent | ExternalPluginIdent;

export interface ListeningPlugin {
    ident: ListenerIdent;
    isOpen?: boolean;
    singleclickPriority?: ListeningPriority;
}

// The open plugin other than `exceptIdent` that listens at `priority`.
export function openListenerAt(
    plugins: ReadonlyArray<ListeningPlugin | undefined>,
    priority: ListeningPriority,
    exceptIdent: ListenerIdent,
): ListenerIdent | undefined {
    return plugins.find(
        plugin =>
            plugin?.isOpen &&
            plugin.singleclickPriority === priority &&
            plugin.ident !== exceptIdent,
    )?.ident;
}

// A plugin listening at high priority, as Windy's forecast or sounding, takes the slot over while
// open and empties it on closing instead of handing it back. An open plugin may take it again once
// no other open plugin listens at high priority.
export function mayReclaimHighPriority(
    plugins: ReadonlyArray<ListeningPlugin | undefined>,
    ident: ListenerIdent,
): boolean {
    const isOpen = plugins.some(plugin => plugin?.ident === ident && plugin.isOpen);
    return isOpen && !openListenerAt(plugins, 'high', ident);
}
