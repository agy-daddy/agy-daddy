import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const docsSiteDir = path.resolve(__dirname, '..');
const sourceDir = path.resolve(docsSiteDir, '..', 'docs', 'assets', 'screenshots');
const targetDir = path.resolve(docsSiteDir, 'public', 'screenshots');

if (!fs.existsSync(sourceDir)) {
  throw new Error(`Missing source screenshots directory: ${sourceDir}`);
}

fs.mkdirSync(targetDir, { recursive: true });

const sourceFiles = fs
  .readdirSync(sourceDir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.(png|jpe?g|webp|svg)$/i.test(entry.name))
  .map((entry) => entry.name)
  .sort();

// Remove stale synced files that no longer exist in docs/assets/screenshots
for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
  if (entry.isFile() && !sourceFiles.includes(entry.name)) {
    fs.unlinkSync(path.join(targetDir, entry.name));
  }
}

for (const fileName of sourceFiles) {
  fs.copyFileSync(path.join(sourceDir, fileName), path.join(targetDir, fileName));
}

console.log(`[sync-assets] Synced ${sourceFiles.length} screenshots from docs/assets/screenshots -> docs-site/public/screenshots`);
