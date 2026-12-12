import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/vendor', { recursive: true });
for (const f of ['bootstrap.min.css', 'bootstrap.rtl.min.css']) copyFileSync(`node_modules/bootstrap/dist/css/${f}`, `public/vendor/${f}`);
