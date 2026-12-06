import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const themeDir = path.resolve(__dirname, '..', '.vitepress', 'theme');

test('ScreenshotGallery.vue preserves natural aspect ratio instead of cropping with cover', () => {
  const gallery = fs.readFileSync(path.join(themeDir, 'components', 'ScreenshotGallery.vue'), 'utf8');
  assert.match(gallery, /\.agy-gallery-thumb\s+img\s*\{[^}]*width:\s*auto;/s);
  assert.match(gallery, /\.agy-gallery-thumb\s+img\s*\{[^}]*height:\s*auto;/s);
  assert.match(gallery, /\.agy-gallery-thumb\s+img\s*\{[^}]*max-width:\s*100%;/s);
  assert.match(gallery, /\.agy-gallery-thumb\s+img\s*\{[^}]*max-height:\s*100%;/s);
  assert.match(gallery, /\.agy-gallery-thumb\s+img\s*\{[^}]*object-fit:\s*contain;/s);
  assert.doesNotMatch(gallery, /\.agy-gallery-thumb\s+img\s*\{[^}]*object-fit:\s*cover;/s);
});

test('custom.css keeps .vp-doc img proportional and constrains zoomed images', () => {
  const css = fs.readFileSync(path.join(themeDir, 'custom.css'), 'utf8');
  assert.match(css, /\.vp-doc\s+img\s*\{[^}]*max-width:\s*100%;/s);
  assert.match(css, /\.vp-doc\s+img\s*\{[^}]*height:\s*auto;/s);
  assert.match(css, /\.medium-zoom-image--opened\s*\{[^}]*object-fit:\s*contain;/s);
});

test('theme index.ts detaches previous medium-zoom instance on route changes', () => {
  const indexTs = fs.readFileSync(path.join(themeDir, 'index.ts'), 'utf8');
  assert.match(indexTs, /zoom\?\.detach\(\)/);
});
