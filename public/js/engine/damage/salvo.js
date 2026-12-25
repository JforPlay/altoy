export function computeSalvo(hitResult, bulletsPerSalvo) {
  const expectedSalvo = hitResult.expectedHit * bulletsPerSalvo * hitResult.hitRate;
  return { expectedSalvo, bulletsPerSalvo, hitRate: hitResult.hitRate, perHit: hitResult };
}
