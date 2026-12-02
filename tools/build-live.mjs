import {readFileSync, writeFileSync, mkdirSync, readdirSync} from 'node:fs';
const assets = {};
for (const base of ['dist', 'dist/assets']) {
  for (const file of readdirSync(base,{withFileTypes:true})) {
    if (!file.isFile()) continue;
    const path = base + '/' + file.name;
    assets[path.slice(4)] = readFileSync(path).toString('base64');
  }
}
mkdirSync('dist/server',{recursive:true});
const worker = ['dist/config.js','dist/quote-engine.js','worker/quote-hold.mjs','worker/bond-final.mjs','worker/service.mjs'].map(file => readFileSync(file,'utf8')).join('\n');
writeFileSync('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+worker);
