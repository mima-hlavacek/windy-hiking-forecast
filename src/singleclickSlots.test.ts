import { describe, expect, it } from 'vitest';
import { mayReclaimHighPriority, openListenerAt } from './singleclickSlots';
import type { ListeningPlugin } from './singleclickSlots';

const SELF = 'windy-plugin-second-layer-overlay';

const self: ListeningPlugin = { ident: SELF, isOpen: true, singleclickPriority: 'high' };
const closedSelf: ListeningPlugin = { ...self, isOpen: false };
const flightTracker: ListeningPlugin = {
    ident: 'ftracker',
    isOpen: true,
    singleclickPriority: 'low',
};
const closedFlightTracker: ListeningPlugin = { ...flightTracker, isOpen: false };
const forecast: ListeningPlugin = { ident: 'detail', isOpen: true, singleclickPriority: 'high' };
const closedForecast: ListeningPlugin = { ...forecast, isOpen: false };
const menu: ListeningPlugin = { ident: 'menu', isOpen: true };

describe('the open low-priority listener a map click is handed to', () => {
    it.each([
        { given: 'an open flight tracker', plugins: [self, menu, flightTracker], then: 'ftracker' },
        { given: 'a closed flight tracker', plugins: [self, closedFlightTracker], then: undefined },
        { given: 'only high-priority listeners', plugins: [self, forecast], then: undefined },
        { given: 'unloaded registry entries', plugins: [undefined, self], then: undefined },
    ])('given $given, it is $then', ({ plugins, then }) => {
        expect(openListenerAt(plugins, 'low', SELF)).toBe(then);
    });
});

describe('reclaiming the high-priority slot', () => {
    it.each([
        { given: 'a high-priority plugin closed', plugins: [self, closedForecast], then: true },
        { given: 'a high-priority plugin still open', plugins: [self, forecast], then: false },
        { given: 'this plugin closed', plugins: [closedSelf, closedForecast], then: false },
        { given: 'only a low-priority listener open', plugins: [self, flightTracker], then: true },
    ])('given $given, is allowed: $then', ({ plugins, then }) => {
        expect(mayReclaimHighPriority(plugins, SELF)).toBe(then);
    });
});
