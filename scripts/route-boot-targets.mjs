/**
 * A ready signal must prove that the default route initialized. Use durable page structure, not transient
 * text.
 * count - N matching elements exist
 * hidden - the named element became hidden
 * event-count - re-dispatch an event until N elements exist; only when initialization otherwise leaves the
 * document unchanged
 * `storage` seeds persisted route state before application scripts run.
 * cutoff 'ready' (default) stops at the signal; 'networkidle' keeps collecting, which proves a deferred load
 * was not merely delayed past readiness.
 */
export const ROUTE_BOOT_TARGETS = Object.freeze([
    {
        key: 'FLEET_SIM',
        path: 'simulators/fleet-sim/',
        ready: {
            kind: 'hidden',
            selector: '#loading-overlay',
            description: 'initial loading overlay hidden',
        },
    },
    {
        key: 'SHIPGIRL_INFO',
        path: 'shipgirl/shipgirl-info/',
        ready: {
            kind: 'count',
            selector: '#shipgirls .shipgirl-card',
            minimum: 1,
            description: 'first ship card rendered',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'SHIPGIRL_STATS',
        path: 'shipgirl/shipgirl-stats/',
        ready: {
            kind: 'count',
            selector: '#shipTableBody tr',
            minimum: 1,
            description: 'first ship ranking rows rendered',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'ISLAND',
        path: 'island/',
        ready: {
            kind: 'count',
            selector: '#character-list .character-card',
            minimum: 1,
            description: 'default character list rendered',
        },
    },
    {
        key: 'ISLAND_RESTAURANT',
        path: 'island/',
        ready: {
            kind: 'count',
            selector: '#restaurant-tabs .restaurant-tab',
            minimum: 1,
            description: 'saved restaurant tab restored and controls rendered',
            storage: {
                key: 'island-active-tab',
                value: 'restaurant',
            },
        },
        cutoff: 'networkidle',
    },
    {
        key: 'PRIVACY',
        path: 'privacy/',
        ready: {
            kind: 'count',
            selector: '.privacy-page h1',
            minimum: 1,
            description: 'static privacy content rendered',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'EVENT_STORY',
        path: 'story-viewer/event-story/',
        ready: {
            kind: 'count',
            selector: '#event-grid .event-year-section',
            minimum: 1,
            description: 'event archive sections rendered',
        },
    },
    {
        key: 'SKIN_LIST',
        path: 'skin/skin-list-viewer/',
        ready: {
            kind: 'count',
            selector: '.sl-results [data-skin-id]',
            minimum: 1,
            description: 'first skin-list batch appended',
        },
    },
    {
        key: 'RESEARCH_TRACKER',
        path: 'shipgirl/research-tracker/',
        ready: {
            kind: 'count',
            selector: '#sidebar-content .rt-research-panel',
            minimum: 1,
            description: 'first faction panel rendered',
        },
    },
    {
        key: 'EQUIP_SKIN',
        path: 'skin/equip-skin-viewer/',
        ready: {
            kind: 'count',
            selector: '#theme-list .esv-theme-item',
            minimum: 1,
            description: 'first equipment-skin theme rendered',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'MAP_VIEWER',
        path: 'map/map-viewer/',
        ready: {
            kind: 'count',
            selector: '#mapSidebar .sidebar-item',
            minimum: 1,
            description: 'default map sidebar rendered',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'SKIN_DETAIL',
        path: 'skin/skin-detail-viewer/',
        ready: {
            kind: 'event-count',
            trigger: '#character-search-input',
            event: 'focus',
            selector: '#character-dropdown-content [role="option"]',
            minimum: 1,
            description: 'initialized character search renders options',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'CROSS_FLEET_BARRAGES',
        path: 'simulators/cross-fleet-barrages/',
        ready: {
            kind: 'count',
            selector: '#cf-tbody .cf-row',
            minimum: 1,
            description: 'first cross-fleet catalog rows rendered',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'SIM_AIRCRAFT',
        path: 'simulators/sim-aircraft/',
        ready: {
            kind: 'count',
            // The '전체' button renders unconditionally, so require a second
            // one: type buttons only exist once the equipment catalog resolves.
            selector: '#type-filter .type-filter-btn',
            minimum: 2,
            description: 'aircraft catalog filters initialized',
        },
        cutoff: 'networkidle',
    },
    {
        key: 'SHIPGIRL_TRACKER',
        path: 'shipgirl/shipgirl-tracker/',
        ready: {
            kind: 'count',
            selector: '#ship-list-container .ship-card',
            minimum: 1,
            description: 'first ledger row rendered',
        },
    },
]);

export const GLOBAL_DOCUMENT_MODULES = Object.freeze(new Set([
    '/altoy/js/utils.js',
    '/altoy/js/global.script.js',
    '/altoy/js/global-search.js',
    '/altoy/js/global.init.js',
]));
