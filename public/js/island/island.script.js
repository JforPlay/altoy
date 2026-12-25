import { init } from './island.engine.js';
import { getStorageItem } from '../utils.js';

document.addEventListener('DOMContentLoaded', async function () {
    setupTabNavigation();
    setupCharacterSearch();

    await init();

    window.IslandEngine.activateTab(getStorageItem('island-active-tab', null));
});

function setupTabNavigation() {
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabContents = document.querySelectorAll('.tab-content');

    tabButtons.forEach((button, index) => {
        const isActive = button.classList.contains('active');
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-controls', `tab-${button.dataset.tab}`);
        button.setAttribute('aria-selected', String(isActive));
        button.tabIndex = isActive ? 0 : -1;

        button.addEventListener('click', () => {
            window.IslandEngine?.activateTab(button.dataset.tab);
        });

        button.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const direction = e.key === 'ArrowRight' ? 1 : -1;
            const nextIndex = (index + direction + tabButtons.length) % tabButtons.length;
            tabButtons[nextIndex].focus();
            tabButtons[nextIndex].click();
        });
    });

    tabContents.forEach(content => {
        const isActive = content.classList.contains('active');
        content.setAttribute('role', 'tabpanel');
        content.setAttribute('aria-hidden', String(!isActive));
        content.hidden = !isActive;
    });
}

function setupCharacterSearch() {
    const searchInput = document.getElementById('character-search');
    if (!searchInput) return;

    let searchTimeout;

    searchInput.addEventListener('input', (e) => {
        const query = e.target.value;

        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            performSearch(query);
        }, 300);
    });

    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            searchInput.value = '';
            performSearch('');
        }
    });
}

function performSearch(query) {
    if (!window.IslandEngine) return;

    const results = window.IslandEngine.searchCharacters(query);
    window.IslandEngine.renderCharacterList(results);
}
