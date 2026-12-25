/* Load bundled OFL fonts via the FontFace API so they work inside Shadow DOM as well as extension pages. */

interface FontSpec {
  readonly family: string;
  readonly weight: string;
  readonly file: string;
}

const BUNDLED_FONTS: readonly FontSpec[] = [
  { family: 'Bowlby One', weight: '400', file: 'fonts/bowlby-one-400.woff2' },
  { family: 'Familjen Grotesk', weight: '500', file: 'fonts/familjen-grotesk-500.woff2' },
  { family: 'Familjen Grotesk', weight: '700', file: 'fonts/familjen-grotesk-700.woff2' }
];

let fontsPromise: Promise<void> | null = null;

function resolveAssetUrl(path: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(path);
  }
  return `/${path}`;
}

export function loadBundledFonts(): Promise<void> {
  if (fontsPromise) return fontsPromise;
  fontsPromise = Promise.all(
    BUNDLED_FONTS.map(async ({ family, weight, file }) => {
      const response = await fetch(resolveAssetUrl(file));
      if (!response.ok) {
        throw new Error(`Failed to load font ${file}: ${response.status}`);
      }
      const data = await response.arrayBuffer();
      const face = new FontFace(family, data, { weight, style: 'normal', display: 'swap' });
      await face.load();
      document.fonts.add(face);
    })
  ).then(() => undefined);
  return fontsPromise;
}
