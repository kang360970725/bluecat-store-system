// Separate entry points. Never load the store app, its env or its API proxy.
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';

const live = process.argv.includes('--uat');
const name = live ? 'floor' : 'handover';
const src = fileURLToPath(new URL('./src', import.meta.url));
const result = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  plugins: [vue()],
  resolve: { alias: { '@': src } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    write: false,
    cssCodeSplit: false,
    lib: {
      entry: src + '/acceptance/handover/' + (live ? 'floor' : 'main') + '.ts',
      formats: ['iife'],
      name: 'HandoverAcceptance'
    }
  }
});
const assets = [result].flat().flatMap((r) => r.output);
const script = assets.find((a) => a.type === 'chunk').code;
const style = assets.find((a) => a.fileName.endsWith('.css')).source;
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${live ? "'self'" : "'none'"}; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>蓝猫电竞 · ${live ? '三岗交接与当班监管' : '交接班演练'}</title><style>${style}</style></head>
<body><div id="app"></div><script>${script.replace(/<\/script/gi, '<\\\/script')}</script></body></html>`;
await mkdir('.dist', { recursive: true });
await writeFile('.dist/' + name + '.html', html);
console.log('生成 .dist/' + name + '.html');
