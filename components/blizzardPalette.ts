/**
 * Shared monochrome palette for the BlizzardLogoHero scene.
 * Lives in its own (non-"use client") module so both the canvas
 * component and any server components (e.g. app/page.tsx) can
 * import the colors without dragging the canvas code through the
 * server boundary.
 *
 * Flip `invertPalette` to swap the whole scene:
 *   false → black logo + black snow on off-white  (default)
 *   true  → white logo + white snow on near-black ("night storm")
 */

export const LIGHT = "#f3f1ec"; // off-white
export const DARK = "#000000";  // ink

export const invertPalette = true;

export const HERO_BG = invertPalette ? DARK : LIGHT;
export const HERO_FG = invertPalette ? LIGHT : DARK;
