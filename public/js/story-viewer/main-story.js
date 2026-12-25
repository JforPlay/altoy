import { setupFactionFilter, FACTION_NAMES } from './faction-filter.js';

document.addEventListener('DOMContentLoaded', () => {
    let activeNations = [];

    function setupNationFilter(storylineData) {
        const button = document.getElementById('filter-button');
        const panel = document.getElementById('filter-panel');
        if (!button || !panel) return;

        const uniqueNations = new Map();
        Object.values(storylineData).forEach(event => {
            (event.shipnation || []).forEach(nationId => {
                if (!uniqueNations.has(nationId) && FACTION_NAMES[nationId]) {
                    uniqueNations.set(nationId, FACTION_NAMES[nationId]);
                }
            });
        });

        setupFactionFilter({
            button,
            panel,
            badge: document.getElementById('filter-badge'),
            options: [...uniqueNations.entries()].sort((a, b) => a[0] - b[0])
                .map(([id, name]) => ({ value: String(id), label: name })),
            onChange: (selected) => {
                activeNations = selected;
                window.StoryViewer.populateEventGrid(document.getElementById('search-bar')?.value || '');
            },
        });
    }

    const mainStoryConfig = {
        viewerType: 'main',

        dataPaths: [
            'data/story-viewer/main_story_index.json',
            'data/story-viewer/shipgirl_data.json'
        ],

        chapterDataPath: 'data/story-viewer/main_story_chapters/chapter_{id}.json',

        processLoadedData: (viewer, dataArray) => {
            viewer.storylineData = dataArray[0];
            viewer.shipgirlData = dataArray[1];
            setupNationFilter(viewer.storylineData);
        },

        filterEvent: (event) => activeNations.length === 0
            || (event.shipnation || []).some(id => activeNations.includes(String(id))),

        getEventMemories: (eventData) => eventData?.memory_id,

        findMemory: (eventData, storyId) => eventData?.memory_id?.find(mem => mem.id == storyId),

        getMemoryStory: (memoryData) => memoryData?.story,

        getEventIconPath: (eventData) => `${window.StoryViewer.BASE_URL}memorystoryline/`,

        getEventLink: (eventData) => {
            const name = (eventData?.name || '').replace(/\s+/g, '');
            if (name.includes('대형작전')) {
                const prefix = window.location.pathname.split('/story-viewer/')[0];
                const normalizedPrefix = prefix.endsWith('/') && prefix.length > 1
                    ? prefix.slice(0, -1)
                    : prefix;
                return `${normalizedPrefix}/story-viewer/world-story/`;
            }
            return null;
        },
    };

    window.StoryViewer.init(mainStoryConfig);

});
