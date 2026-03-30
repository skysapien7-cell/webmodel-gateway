import { chromium } from 'playwright-core';
import fs from 'node:fs';

const p = chromium.executablePath();
console.log('path:', p);
console.log('exists:', fs.existsSync(p));
try {
  fs.accessSync(p);
  console.log('accessSync: OK');
} catch(e) {
  console.log('accessSync FAIL:', e.code, e.message);
}
