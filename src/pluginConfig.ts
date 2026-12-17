import type { ExternalPluginConfig } from '@windy/interfaces';

const config: ExternalPluginConfig = {
    name: 'windy-plugin-second-layer-overlay',
    version: '0.1.7',
    icon: '☰',
    title: 'Stacked Layers',
    description: 'Draw multiple weather layers as an overlay. Example: View rain over clouds over temperature to have a complete overview whether to go outside or read a book. Another example: View clouds in the flight tracker.',
    author: 'Míma Hlaváček',
    repository: 'https://github.com/mima-hlavacek/windy-hiking-forecast',
    desktopUI: 'embedded',
    mobileUI: 'small',
    routerPath: '/second-layer-overlay',
    listenToSingleclick: true,
    private: true,
};

export default config;
