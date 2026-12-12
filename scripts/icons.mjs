import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const mark = readFileSync('app/public/favicon.svg', 'utf8');
const directory = 'desktop/dist/icons';
mkdirSync(directory, { recursive: true });
for (const [file, width] of [['icon', 1024], ['tray', 32], ['trayTemplate', 16], ['trayTemplate@2x', 32]]) {
  const svg = file.includes('Template') ? mark.replaceAll('#5ea8f9', '#000000').replaceAll('#0069c1', '#000000') : mark;
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render();
  if (!image.pixels.some(byte => byte)) throw new Error('Empty Waypoint icon');
  writeFileSync(directory + '/' + file + '.png', image.asPng());
}
