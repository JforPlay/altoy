/**
 * `voice_alt_kind`: a second FULL voice bank in the KR client, with `voicelink_alt` per field.
 * 'cn' = Chinese language pack (Dragon Empery ships; default bank is JP)
 * 'cv' = second-CV recording (recast ships)
 */

export const VOICE_MODE_DEFAULT = 'default';
export const VOICE_MODE_ALT = 'alt';

export function voiceToggleLabels(kind) {
    return kind === 'cn'
        ? { default: 'JP', alt: 'CN' }
        : { default: '기본 CV', alt: '대체 CV' };
}

/** The mode is sticky across skins: 'alt' on a skin without an alt bank would disable every play button. */
export function effectiveVoiceMode(kind, requestedMode) {
    return kind ? requestedMode : VOICE_MODE_DEFAULT;
}

/**
 * Alt mode deliberately does NOT fall back to the default bank: a missing recording renders as a disabled
 * button instead of silently mixing banks.
 */
export function resolveVoiceSrc({ src = '', altSrc = '' } = {}, mode) {
    return mode === VOICE_MODE_ALT ? altSrc : src;
}
