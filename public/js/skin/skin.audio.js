import { createIcon, getStorageItem, setStorageItem, showToast } from '../utils.js';

const VOLUME_KEY = 'skinVoiceVolume';

function storedVolume() {
    const volume = Number(getStorageItem(VOLUME_KEY, '0.3'));
    return volume >= 0 && volume <= 1 ? volume : 0.3;
}

const state = {
    currentAudio: null,
    currentPlayButton: null,
    currentLabel: '',
    globalVolume: storedVolume(),
    playbackSubscribers: new Set()
};

function subscribePlayback(callback) {
    if (typeof callback !== 'function') return () => {};
    state.playbackSubscribers.add(callback);
    return () => state.playbackSubscribers.delete(callback);
}

/**
 * `playing` is passed in, not read off `audio.paused`: play() resolves asynchronously, so a fresh play would
 * be reported as stopped.
 */
function notifyPlayback(playing) {
    const audio = state.currentAudio;
    const duration = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
    const snapshot = {
        playing,
        label: state.currentLabel,
        currentTime: playing && audio ? audio.currentTime : 0,
        duration: playing ? duration : 0
    };
    state.playbackSubscribers.forEach(callback => {
        try {
            callback(snapshot);
        } catch (e) {
            console.error('Playback subscriber failed:', e);
        }
    });
}

function stopCurrentAudio() {
    if (state.currentAudio) {
        state.currentAudio.pause();
        state.currentAudio.currentTime = 0;
        state.currentAudio = null;
    }
    if (state.currentPlayButton) {
        markButton(state.currentPlayButton, false);
        state.currentPlayButton = null;
    }
    state.currentLabel = '';
    notifyPlayback(false);
}

function markButton(button, playing) {
    button.replaceChildren(createIcon(playing ? 'fas fa-stop' : 'fas fa-play'));
    button.classList.toggle('playing', playing);
}

/** Call after re-rendering voice rows: hands the running clip to the new button of the same line. */
function syncPlayingButton() {
    const src = state.currentAudio && state.currentPlayButton?.dataset.src;
    if (!src || state.currentPlayButton.isConnected) return;
    const button = [...document.querySelectorAll('.play-voice-btn')].find(b => b.dataset.src === src);
    if (!button) return;
    state.currentPlayButton = button;
    markButton(button, true);
}

function handlePlayClick(event) {
    const button = event.target.closest('.play-voice-btn');
    if (!button) return;

    const src = button.getAttribute('data-src');
    if (!src) return;

    if (button === state.currentPlayButton) {
        stopCurrentAudio();
    } else {
        stopCurrentAudio();
        const audio = new Audio(src);
        state.currentPlayButton = button;
        state.currentLabel = button.dataset.label || '';
        state.currentAudio = audio;
        audio.volume = state.globalVolume;
        // A broken file reports through both the event and the promise; a superseded clip through neither.
        const onFail = (e) => {
            if (state.currentAudio !== audio) return;
            console.error('Error playing audio:', e);
            stopCurrentAudio();
            showToast('음성을 재생하지 못했습니다.', 'error');
        };
        audio.addEventListener('error', onFail);
        audio.play().catch(onFail);
        markButton(button, true);
        audio.addEventListener('ended', stopCurrentAudio);
        // Guarded against the element that was just superseded: a trailing event
        // from the previous clip must not re-announce playback after a stop.
        const onProgress = () => {
            if (state.currentAudio === audio) notifyPlayback(true);
        };
        audio.addEventListener('timeupdate', onProgress);
        audio.addEventListener('loadedmetadata', onProgress);
        notifyPlayback(true);
    }
}

/**
 * Checks for a FINITE duration, not just an audio element: it is NaN until `loadedmetadata`, and assigning
 * currentTime against it throws in some engines.
 */
function seekTo(seconds) {
    const audio = state.currentAudio;
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.min(Math.max(0, seconds), audio.duration);
    // `timeupdate` lags a frame behind the thumb, so push now. Always `true`, not `!audio.paused`: play() may
    // not have resolved yet, and that would announce a stop mid-drag.
    notifyPlayback(true);
}

function handleVolumeChange(event) {
    state.globalVolume = event.target.value / 100;
    setStorageItem(VOLUME_KEY, String(state.globalVolume));

    if (state.currentAudio) {
        state.currentAudio.volume = state.globalVolume;
    }

    const allVolumeSliders = document.querySelectorAll('.volume-slider');
    const allVolumePercentages = document.querySelectorAll('.volume-percentage');

    allVolumeSliders.forEach(slider => {
        slider.value = Math.round(state.globalVolume * 100);
    });

    allVolumePercentages.forEach(percentage => {
        percentage.textContent = `${Math.round(state.globalVolume * 100)}%`;
    });

    updateVolumeIcon();
}

function updateVolumeIcon() {
    document.querySelectorAll('.volume-icon').forEach(icon => { icon.className = volumeIconClass(); });
}

function volumeIconClass() {
    const volume = state.globalVolume;
    // Full names, so tests/infra/icons.test.mjs can see them.
    const icon = volume === 0 ? 'fas fa-volume-mute' : volume < 0.5 ? 'fas fa-volume-down' : 'fas fa-volume-up';
    return `${icon} volume-icon`;
}

function createVolumeControlElement() {
    const volumePercentage = Math.round(state.globalVolume * 100);

    const container = document.createElement('div');
    container.className = 'volume-control-container';

    const icon = createIcon(volumeIconClass());

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'volume-slider';
    slider.min = '0';
    slider.max = '100';
    slider.value = String(volumePercentage);
    slider.setAttribute('aria-label', '볼륨 조절');

    const percentage = document.createElement('span');
    percentage.className = 'volume-percentage';
    percentage.textContent = `${volumePercentage}%`;

    container.append(icon, slider, percentage);
    return container;
}

function attachVolumeListeners() {
    document.querySelectorAll('.volume-slider')
        .forEach(slider => slider.addEventListener('input', handleVolumeChange));
}

export {
    stopCurrentAudio,
    handlePlayClick,
    syncPlayingButton,
    subscribePlayback,
    seekTo,
    createVolumeControlElement,
    attachVolumeListeners,
    updateVolumeIcon
};
