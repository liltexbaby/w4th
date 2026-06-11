/**
 * Slide data for the W4TH canvas carousel.
 *
 * This is the Supabase seam: replace the static SLIDES array with a
 * fetchSlides() call and nothing else in the codebase needs to change.
 *
 * Image assets live in /public/slides/ (drop PNG or JPG files there).
 * The logo slide uses /public/w4th-logo.svg directly.
 */

export type Slide = {
  /** Stable unique key — used as the React key for canvas remount. */
  id: string;
  type: "logo" | "artist";
  /** Path to the image asset, relative to /public (or an absolute URL). */
  src: string;
  /** Text shown in the top-left overlay of the canvas. */
  label: string;
  /**
   * true  → scale image to cover the full canvas (portrait fills, object-fit:cover).
   * false → centered at logoScale fraction of the canvas (logo treatment).
   */
  coverCanvas: boolean;
  /**
   * Invert the luminance before dithering.
   * Use for images where the subject is light-on-dark so dithering reads correctly.
   */
  invertImage?: boolean;
  /** How long (ms) to hold this slide before advancing. */
  durationMs: number;
};

export const SLIDES: Slide[] = [
  {
    id: "logo-test",
    type: "artist",
    src: "/slides/logotest.png",
    label: "W4TH RECORDS",
    coverCanvas: true,
    invertImage: true,
    durationMs: 10000,
  },
  {
    id: "sk8star",
    type: "artist",
    src: "/slides/sk8star.gif",
    label: "sk8star",
    coverCanvas: true,
    invertImage: true,
    durationMs: 10000,
  },
  {
    id: "tommy-fleece",
    type: "artist",
    src: "/slides/tommy-fleece.gif",
    label: "tommy fleece",
    coverCanvas: true,
    invertImage: true,
    durationMs: 10000,
  },

];
