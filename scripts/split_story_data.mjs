import fs from 'fs';
import path from 'path';
import { buildActorIndex } from './story-actor-index.mjs';

const INPUT = 'public/data/story-viewer/main_story_data.json';
const OUTPUT_DIR = 'public/data/story-viewer/main_story_chapters';
const INDEX_FILE = 'public/data/story-viewer/main_story_index.json';

const actorSources = [];

const asActorSource = (src, id, name, memories, subtype) => ({
    src,
    id,
    name,
    subtype,
    memories: (memories || []).map((m) => ({
        id: m.id,
        // Event memories title on `title`, main/world on `name`.
        title: m.title || m.name || '',
        scripts: m.story?.scripts,
    })),
});

const rawData = fs.readFileSync(INPUT, 'utf-8');
const data = JSON.parse(rawData);

if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

const index = {};
let totalChapterSize = 0;

for (const [chapterId, chapterData] of Object.entries(data)) {
    index[chapterId] = {
        id: chapterData.id || chapterId,
        name: chapterData.name,
        description: chapterData.description || '',
        icon: chapterData.icon || '',
        link_event: chapterData.link_event || null,
        shipnation: chapterData.shipnation || '',
        sort: chapterData.sort || 0,
        memoryCount: chapterData.memory_id ? chapterData.memory_id.length : 0
    };

    actorSources.push(asActorSource('m', index[chapterId].id, chapterData.name, chapterData.memory_id));

    const chapterPath = path.join(OUTPUT_DIR, `chapter_${chapterId}.json`);
    const chapterJson = JSON.stringify(chapterData);
    fs.writeFileSync(chapterPath, chapterJson);
    totalChapterSize += chapterJson.length;

    console.log(`Chapter ${chapterId}: ${chapterData.name} (${(chapterJson.length / 1024).toFixed(1)} KB, ${index[chapterId].memoryCount} memories)`);
}

const indexJson = JSON.stringify(index);
fs.writeFileSync(INDEX_FILE, indexJson);

console.log('\n--- Summary ---');
console.log(`Total chapters: ${Object.keys(data).length}`);
console.log(`Index file: ${(indexJson.length / 1024).toFixed(1)} KB`);
console.log(`Total chapter files: ${(totalChapterSize / 1024 / 1024).toFixed(2)} MB`);
console.log(`Original file: ${(rawData.length / 1024 / 1024).toFixed(2)} MB`);
console.log(`\nFiles written to: ${OUTPUT_DIR}/`);
console.log(`Index written to: ${INDEX_FILE}`);

const EVENT_INPUT = 'public/data/story-viewer/event_story_data.json';
const EVENT_OUTPUT_DIR = 'public/data/story-viewer/event_story_chunks';
const EVENT_INDEX_FILE = 'public/data/story-viewer/event_story_index.json';

if (fs.existsSync(EVENT_INPUT)) {
    const eventData = JSON.parse(fs.readFileSync(EVENT_INPUT, 'utf-8'));
    if (!fs.existsSync(EVENT_OUTPUT_DIR)) fs.mkdirSync(EVENT_OUTPUT_DIR, { recursive: true });

    const eventIndex = {};
    for (const [id, entry] of Object.entries(eventData)) {
        const rec = {
            id: entry.id || Number(id),
            name: entry.name || '',
            description: entry.description || '',
            icon: entry.icon || '',
            subtype: entry.subtype ?? null,
            year: entry.year ?? null,
            dateRange: entry.dateRange || '',
            faction: entry.faction || '',
            ships: entry.ships || [],
            memoryCount: entry.memory_id ? entry.memory_id.length : 0,
            route: entry.route || 'inline',
        };
        if (rec.route === 'deeplink') {
            rec.deeplinkPath = entry.deeplinkPath || 'story-viewer/main-story/';
            rec.deeplinkEventId = entry.deeplinkEventId ?? null;
        }
        eventIndex[id] = rec;
        actorSources.push(asActorSource('e', rec.id, rec.name, entry.memory_id, rec.subtype));
        fs.writeFileSync(path.join(EVENT_OUTPUT_DIR, `chunk_${id}.json`), JSON.stringify(entry));
    }
    fs.writeFileSync(EVENT_INDEX_FILE, JSON.stringify(eventIndex));
    console.log(`\n[event-story] ${Object.keys(eventData).length} events → index + chunks`);
}

const SECRETARY_OUTPUT_DIR = 'public/data/story-viewer/secretary_story_chapters';
const readStory = (name) => JSON.parse(fs.readFileSync(`public/data/story-viewer/${name}.json`, 'utf-8'));
const secretaryTasks = readStory('secretary_task_data');
const secretaryStories = readStory('secretary_story_data');
fs.mkdirSync(SECRETARY_OUTPUT_DIR, { recursive: true });
for (const [groupId, group] of Object.entries(readStory('secretary_task_groups'))) {
    const memory_id = Array.isArray(group) ? group : (group?.tasks || []);
    const stories = {};
    for (const taskId of memory_id) {
        const story = secretaryStories[secretaryTasks[taskId]?.story_id?.toLowerCase()];
        if (story) stories[taskId] = story;
    }
    // `memory_id` is what the engine checks to see that a chapter is already loaded.
    fs.writeFileSync(path.join(SECRETARY_OUTPUT_DIR, `chapter_${groupId}.json`), JSON.stringify({ memory_id, stories }));
}

const WORLD_INPUT = 'public/data/story-viewer/world_story_data.json';
const ACTOR_TABLE = 'public/data/story-viewer/shipgirl_data.json';
const ACTOR_INDEX_FILE = 'public/data/story-viewer/story_actor_index.json';

if (fs.existsSync(WORLD_INPUT)) {
    const worldData = JSON.parse(fs.readFileSync(WORLD_INPUT, 'utf-8'));
    for (const [chapterId, chapter] of Object.entries(worldData)) {
        actorSources.push(asActorSource('w', Number(chapterId), chapter.name, chapter.child));
    }
}

const SHIP_INFO = 'public/data/ship_info_lite.json';
const NATION_MAP = 'public/data/mapping/nationality_mapping.json';
const shipInfo = {};
if (fs.existsSync(SHIP_INFO)) {
    const nations = fs.existsSync(NATION_MAP) ? JSON.parse(fs.readFileSync(NATION_MAP, 'utf-8')) : {};
    for (const ship of JSON.parse(fs.readFileSync(SHIP_INFO, 'utf-8'))) {
        if (ship?.gid) {
            shipInfo[ship.gid] = { rarity: ship.rarity, faction: nations[ship.nationality]?.name || '' };
        }
    }
}

const actorTable = JSON.parse(fs.readFileSync(ACTOR_TABLE, 'utf-8'));
const actorIndex = buildActorIndex(actorSources, actorTable, shipInfo);
const actorJson = JSON.stringify(actorIndex);
fs.writeFileSync(ACTOR_INDEX_FILE, actorJson);
console.log(
    `[story-search] ${actorIndex.memories.length} memories, `
    + `${Object.keys(actorIndex.ships).length} characters → ${(actorJson.length / 1024).toFixed(0)} KB`
);
