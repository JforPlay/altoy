/**
 * One alternative per gear slot (`equips[i].alt`) and one per card (`slot.alt`): a choice the user keeps beside
 * the one in use. No calculation reads `alt`, so an alternative counts only once it is swapped in.
 */
const _bare = ({ id, level }) => ({ id, level });

/** `gear` null takes it off: the worn gear with its alternative, or the alternative alone. */
export function setGear(cfg, index, gear, asAlt = false) {
    if (!cfg.equips) cfg.equips = new Array(5).fill(null);
    const worn = cfg.equips[index];
    const [main, alt] = asAlt ? [worn && _bare(worn), gear] : [gear, worn?.alt];
    cfg.equips[index] = main && alt ? { ...main, alt } : main || null;
}

export function swapGear(cfg, index) {
    const worn = cfg.equips?.[index];
    if (worn?.alt) cfg.equips[index] = { ...worn.alt, alt: _bare(worn) };
}

/** The card after its main ship changed. */
export const withShip = (card, ship) => (card?.alt ? { ...ship, alt: card.alt } : ship);

export function swapShip(card) {
    if (!card?.alt) return card;
    const { alt, ...main } = card;
    return { ...alt, alt: main };
}
