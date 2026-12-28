import { fetchJSON, resolveUrl, dataForToyUrl, createImgElement, makeKeyboardActivatable } from '../utils.js';

// Last id_2 with a card in assets/img/. The game ships no finished card: the client composes one from a background,
// the title strip and the number, and WSL build_world_file_cards.py does the same. Run it for a new group, then raise
// this. Groups above it fall back to the game's title banner, keyed by `t` (name_abbreviate).
const LAST_CARD_ID = 501;

document.addEventListener('DOMContentLoaded', () => {
    const galleryContainer = document.getElementById('gallery-container');
    const contentContainer = document.getElementById('content-container');

    function initialize(data) {
        galleryContainer.textContent = '';

        for (const key in data) {
            const itemData = data[key];
            const galleryItem = document.createElement('div');
            galleryItem.className = 'gallery-item';
            galleryItem.setAttribute('aria-pressed', 'false');
            const groupId = Number(itemData.id_2);
            const isCard = Number.isNaN(groupId) || groupId <= LAST_CARD_ID; // hanazuki has its own picture
            const art = isCard
                ? resolveUrl(`assets/img/${itemData.id_2}.webp`)
                : (itemData.t ? dataForToyUrl(`collectionfiletitle/${itemData.t}.webp`) : '');
            if (art) {
                galleryItem.style.backgroundImage = `url('${art}')`;
                if (!isCard) galleryItem.classList.add('banner');
            }

            const itemName = document.createElement('div');
            itemName.className = 'gallery-item-name';
            itemName.textContent = key;

            galleryItem.appendChild(itemName);

            makeKeyboardActivatable(galleryItem, () => {
                const currentActive = document.querySelector('.gallery-item.active');
                if (currentActive) {
                    currentActive.classList.remove('active');
                    currentActive.setAttribute('aria-pressed', 'false');
                }
                galleryItem.classList.add('active');
                galleryItem.setAttribute('aria-pressed', 'true');

                displayContent(itemData.child);

                if (window.innerWidth <= 768) {
                    contentContainer.scrollIntoView({ behavior: 'smooth' });
                }
            });

            galleryContainer.appendChild(galleryItem);
        }
    }

    /** `pic` is written only for documents whose illustration was extracted, so it never points at a 404. */
    function displayContent(childData) {
        contentContainer.querySelector('.placeholder')?.remove();
        
        const paragraphs = contentContainer.querySelectorAll('.content-paragraph');
        paragraphs.forEach(p => p.remove());

        childData.forEach(paragraph => {
            const paragraphContainer = document.createElement('div');
            paragraphContainer.className = 'content-paragraph';

            const title = document.createElement('h2');
            title.textContent = paragraph.name;
            paragraphContainer.appendChild(title);

            if (paragraph.subTitle && paragraph.subTitle.trim() !== '') {
                const subTitle = document.createElement('h3');
                subTitle.textContent = paragraph.subTitle;
                paragraphContainer.appendChild(subTitle);
            }

            const content = document.createElement('p');
            String(paragraph.content || '').split('\n').forEach((line, index) => {
                if (index > 0) content.appendChild(document.createElement('br'));
                content.appendChild(document.createTextNode(line));
            });
            paragraphContainer.appendChild(content);

            if (paragraph.pic) {
                paragraphContainer.appendChild(createImgElement(
                    dataForToyUrl(`collectionfileillustration/${paragraph.pic}.webp`),
                    paragraph.name || '',
                    { className: 'content-illustration' }
                ));
            }

            contentContainer.appendChild(paragraphContainer);
        });
        
        contentContainer.scrollTop = 0;
    }

    function setupFontControls() {
        const fontIncreaseBtn = document.getElementById('font-increase');
        const fontDecreaseBtn = document.getElementById('font-decrease');
        if (!fontIncreaseBtn || !fontDecreaseBtn) return;

        let currentFontSize = 16;
        const step = 1;
        const minSize = 12;
        const maxSize = 22;

        const updateFontSize = () => {
            contentContainer.style.fontSize = `${currentFontSize}px`;
        };

        updateFontSize();

        fontIncreaseBtn.addEventListener('click', () => {
            if (currentFontSize < maxSize) {
                currentFontSize += step;
                updateFontSize();
            }
        });

        fontDecreaseBtn.addEventListener('click', () => {
            if (currentFontSize > minSize) {
                currentFontSize -= step;
                updateFontSize();
            }
        });
    }

    // Written by WSL story_world_file_collection.py, which MERGES into this file: 하나즈키 요약 is hand-made and
    // the config has never produced it.
    fetchJSON('data/story-viewer/world_collection_data.json')
        .then(data => {
            initialize(data);
            setupFontControls();
        })
        .catch(error => {
            console.error('Error loading world data:', error);
            contentContainer.textContent = '';
            const errorMessage = document.createElement('div');
            errorMessage.className = 'placeholder';
            errorMessage.style.color = 'red';
            const label = document.createElement('strong');
            label.textContent = 'Error:';
            errorMessage.append(label, document.createTextNode(' 스토리 데이터 파일을 불러올 수 없습니다.'));
            contentContainer.appendChild(errorMessage);
        });
});
