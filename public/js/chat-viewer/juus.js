import { ChatViewerEngine } from './chat-viewer.engine.js';

document.addEventListener('DOMContentLoaded', () => {
    new ChatViewerEngine({
        dataUrl: 'data/chat-viewer/juus_chat_data.json',
        // Local KR map built by juustagram_process from activity_ins_ship_group_template.
        shipGroupIdUrl: 'data/juustagram_usernames.json',
        defaultDelay: 1300,
        initialDelay: 100
    });
});
