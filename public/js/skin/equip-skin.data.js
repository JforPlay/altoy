import { fetchJSON, fetchJSONWithCache, resolveUrl, DATA_FOR_TOY_BASE } from '../utils.js';

const EQUIP_TYPE_NAMES = {
    1: '구축함포', 2: '경순함포', 3: '중순함포', 4: '전함포',
    5: '어뢰', 6: '대공포', 7: '전투기', 8: '뇌격기', 9: '폭격기',
    10: '설비', 11: '대구경포', 12: '수상기', 13: '잠수어뢰', 15: '대잠기',
};

const EQUIP_ICON_BASE = `${DATA_FOR_TOY_BASE}/equips/`;
const SKIN_SPRITE_BASE = `${DATA_FOR_TOY_BASE}/equip_skin_sprites/`;

const AIRCRAFT_EQUIP_TYPES = new Set([7, 8, 9, 12, 15]);

export function isAircraftSkin(skin) {
    return (skin.equip_type || []).some(t => AIRCRAFT_EQUIP_TYPES.has(t));
}

/**
 * The picture a skin puts on its shells. A plane skin's bullet_name is the plane itself;
 * its bombs or torpedoes have their own (battleweaponunit.lua setBulletSkin).
 */
export function shellSpriteName(skin) {
    return isAircraftSkin(skin) ? skin.derivate_torpedo || skin.derivate_boom || skin.derivate_bullet : skin.bullet_name;
}

class EquipSkinData {
    constructor() {
        this.skins = {};
        this.themes = {};
        this.themeList = [];

        this.weaponData = {};
        this.barrageData = {};
        this.bulletData = {};
        this.simDataLoaded = false;
        this._simDataPromise = null;

        this._spriteCache = {};
    }

    async loadData() {
        const [skins, themes] = await Promise.all([
            fetchJSON(resolveUrl('data/equip/equip_skin_template.json')),
            fetchJSON(resolveUrl('data/equip/equip_skin_theme_template.json')),
        ]);

        this.skins = skins;
        this.themes = themes;

        this.themeList = Object.values(themes)
            .filter(t => t && t.id)
            .sort((a, b) => a.id - b.id);

        return { skins, themes };
    }

    async loadSimData() {
        if (this.simDataLoaded) return;
        if (this._simDataPromise) return this._simDataPromise;

        this._simDataPromise = fetchJSONWithCache(
            resolveUrl('data/sim/weapon_chunks/equip_skins.json'), { maxAge: 86400000 }
        ).then(({ weapons, barrages, bullets }) => {
            this.weaponData = weapons;
            this.barrageData = barrages;
            this.bulletData = bullets;
            this.simDataLoaded = true;
        }).catch(error => {
            this._simDataPromise = null;
            throw error;
        });

        return this._simDataPromise;
    }

    getSkin(skinId) {
        return this.skins[String(skinId)];
    }

    getTheme(themeId) {
        return this.themes[String(themeId)];
    }

    getSkinsForTheme(themeId) {
        const theme = this.getTheme(themeId);
        if (!theme || !theme.ids) return [];
        return theme.ids
            .map(id => this.getSkin(id))
            .filter(Boolean);
    }

    getEquipTypeName(typeCode) {
        return EQUIP_TYPE_NAMES[typeCode] || `타입${typeCode}`;
    }

    getEquipIconUrl(iconId) {
        if (!iconId) return '';
        return `${EQUIP_ICON_BASE}${encodeURIComponent(iconId)}.webp`;
    }

    getSpriteUrl(bulletName) {
        if (!bulletName) return '';
        return `${SKIN_SPRITE_BASE}${encodeURIComponent(bulletName)}.webp`;
    }

    async preloadSprite(bulletName) {
        if (!bulletName) return null;
        if (this._spriteCache[bulletName]) return this._spriteCache[bulletName];
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                this._spriteCache[bulletName] = img;
                resolve(img);
            };
            img.onerror = () => resolve(null);
            img.src = this.getSpriteUrl(bulletName);
        });
    }
}

export { EquipSkinData };
