import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
const assets = {};
// Only these assets belong to the deposit flow. Old live checkout pages stay out of the bundle.
for (const path of [
  'index.html', 'style.css', 'booking-summary.css', 'config.js', 'quote-engine.js', 'content.js',
  'illustrations.js', 'app.js', 'mobile.js', 'booking-deposit.js', 'faq.html', 'faq.js',
  'quote-hold.html', 'bond-authorisation.css', 'booking-summary.js', 'booking-return.js',
  'assets/Metropolis.woff2', 'assets/Metropolis-Bold.woff2', 'assets/logo.png'
]) {
  assets['/' + path] = readFileSync('dist/' + path).toString('base64');
}
mkdirSync('dist/server',{recursive:true});
const worker = ['dist/config.js','dist/quote-engine.js','worker/order-mail.mjs','worker/deposit-stripe.mjs','worker/deposit-preview.mjs'].map(file => readFileSync(file,'utf8')).join('\n');
writeFileSync('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+worker);
