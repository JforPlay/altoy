import { createImgElement, makeKeyboardActivatable } from '../utils.js';

document.addEventListener('DOMContentLoaded', () => {
    let CHARACTER_GROUPS = {};

    const hofConfig = {
        viewerType: 'hof',

        // Neither HOF file has a producer in the WSL pipeline: both are hand-made. "dummy" is only part of
        // the filename; the page needs both.
        dataPaths: [
            'data/story-viewer/hof_kr.json',
            'data/story-viewer/hof_kr_dummy.json',
            'data/story-viewer/shipgirl_data.json'
        ],

        processLoadedData: (viewer, dataArray) => {
            const rawHofData = dataArray[0];
            const rawDummyData = dataArray[1];
            viewer.shipgirlData = dataArray[2];

            viewer.storylineData = {};

            for (const [characterKey, characterData] of Object.entries(rawHofData)) {
                viewer.storylineData[characterKey] = {
                    id: characterKey,
                    name: characterData.kr_name,
                    icon: characterData.icon,
                    memory_id: [{
                        id: characterKey,
                        name: characterData.kr_name,
                        story: { scripts: characterData.scripts }
                    }]
                };
            }

            // Dummy entries get a prefix so they don't collide with real character keys.
            const dummyCharacterNames = [];
            for (const [characterKey, characterData] of Object.entries(rawDummyData)) {
                const dummyKey = `dummy_${characterKey}`;
                viewer.storylineData[dummyKey] = {
                    id: dummyKey,
                    name: characterData.kr_name,
                    icon: characterData.icon,
                    memory_id: [{
                        id: dummyKey,
                        name: characterData.kr_name,
                        story: { scripts: characterData.scripts }
                    }]
                };
                dummyCharacterNames.push(dummyKey);
            }

            CHARACTER_GROUPS = {
                "2019 Hall of Fame": ["벨파스트", "모나크", "엔터프라이즈"],
                "2021 Hall of Fame": ["에기르", "체셔", "뉴저지"],
                "2023 Hall of Fame": ["힌덴부르크", "임플래커블", "다이호"],
                "2023 Hall of Fame (찐빠 - 보관용)": dummyCharacterNames
            };
        },

        getEventMemories: (eventData) => eventData?.memory_id,
        findMemory: (eventData, storyId) => eventData?.memory_id?.[0],
        getMemoryStory: (memoryData) => memoryData?.story,
        getEventIconPath: () => '',
    };

    window.StoryViewer.init(hofConfig);

    window.StoryViewer.populateEventGrid = function(searchTerm = '') {
        const eventGrid = this.elements.eventGrid;
        eventGrid.textContent = '';

        for (const [groupTitle, characterNames] of Object.entries(CHARACTER_GROUPS)) {
            const groupWrapper = document.createElement('div');
            groupWrapper.className = 'hof-gallery-group';

            if (groupTitle.includes('찐빠') || groupTitle.includes('초안')) {
                groupWrapper.classList.add('dummy-section');
            }

            const titleElement = document.createElement('h2');
            titleElement.className = 'hof-group-title';
            titleElement.textContent = groupTitle;
            groupWrapper.appendChild(titleElement);

            const grid = document.createElement('div');
            grid.className = 'hof-character-grid';

            characterNames.forEach(characterName => {
                const eventData = this.storylineData[characterName];
                if (eventData) {
                    const card = document.createElement('div');
                    card.className = 'hof-character-card story-card';

                    card.appendChild(createImgElement(eventData.icon, eventData.name, { className: 'hof-card-image' }));
                    const name = document.createElement('div');
                    name.className = 'hof-card-name';
                    name.textContent = eventData.name;
                    card.appendChild(name);

                    makeKeyboardActivatable(card, () => {
                        this.currentEventId = characterName;
                        const memoryData = eventData.memory_id[0];
                        this.startStory(memoryData, true);
                    });
                    grid.appendChild(card);
                }
            });

            groupWrapper.appendChild(grid);
            eventGrid.appendChild(groupWrapper);
        }
    };

    window.StoryViewer.returnToMemorySelection = function() {
        this.switchView(this.elements.eventSelectionView);
        this.updateUrl(null, null, true);
    };

});
