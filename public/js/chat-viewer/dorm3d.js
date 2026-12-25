import { ChatViewerEngine } from './chat-viewer.engine.js';

document.addEventListener('DOMContentLoaded', () => {
    new ChatViewerEngine({
        dataUrl: 'data/chat-viewer/dorm3d_data.json',
        defaultDelay: 1300,
        initialDelay: 100,

        customHandlers: {
            /**
             * Type 4 scripts in Dorm3D are special events (not stickers).
             * Apply a brief shake animation to the last bubble as a substitute.
             */
            handleType4: function(script) {
                const lastBubble = this.els.log.lastElementChild;
                if (lastBubble) {
                    lastBubble.classList.add('shake-effect');
                    this.setTrackedTimeout(() => lastBubble.classList.remove('shake-effect'), 700);
                }
            }
        }
    });
});
