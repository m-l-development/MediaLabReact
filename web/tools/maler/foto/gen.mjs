import {createRequire} from 'node:module'; import fs from 'node:fs'; import path from 'node:path'
// Bruk: node tools/maler/foto/gen.mjs <bildemappe> [malnummer …]   (se README.md)
const HERE=import.meta.dirname, IMG=process.argv[2]
const {chromium}=createRequire(import.meta.url)('@playwright/test')
const files=fs.readdirSync(IMG).filter(f=>f.endsWith('.jpg'))
const all=fs.readFileSync(path.join(HERE,'spec.txt'),'utf8').split('\n'); let cat=''; const specs=[]
for(const l of all){if(l.startsWith('#')){cat=l.slice(2);continue} if(!l.trim())continue; const [fmt,lay,ph,font,title,...rest]=l.split('|')
 const file=files.find(f=>f.includes(ph)); if(!file){specs.push({n:specs.length+1});continue} specs.push({n:specs.length+1,cat,fmt,lay,file,org:/^\w\|bak\|\d+\|\w+!/.test(l),lite:font.includes('<'),font:font.split(':')[0].replace(/[!<]/,''),color:font.split(':')[1],title:title.replaceAll('/','\n'),rest})}
const want=process.argv.slice(3).map(Number).filter(Boolean); const run=want.length?specs.filter(s=>want.includes(s.n)&&s.file):specs.filter(s=>s.file)
const b=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}); const p=await b.newPage({viewport:{width:1200,height:900}})
p.on('pageerror',e=>console.log('ERR',e.message)); p.on('console',m=>m.text().startsWith('>')&&console.log(m.text()))
await p.route('**/blank.html',r=>r.fulfill({contentType:'text/html',body:'<link rel=stylesheet href=/fonts/fonts.css><body>'}))
await p.route('**/pic/*',r=>{const f=IMG+'/'+r.request().url().split('/').pop();return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404})})
await p.goto('http://127.0.0.1:5195/app/blank.html')
await p.addScriptTag({content:fs.readFileSync(path.join(HERE,'engine.js'),'utf8')}); await p.evaluate(()=>window.init())
const out=fs.existsSync(IMG+'/docs.json')?JSON.parse(fs.readFileSync(IMG+'/docs.json')):{}
for(const s of run){try{const r=await p.evaluate(s=>window.make(s),s); out[s.n]={...s,doc:r.doc}; if(r.note)console.log(s.n,s.title.replace('\n',' '),r.note)}catch(e){console.log(s.n,'FEIL',e.message.slice(0,200))}}
fs.writeFileSync(IMG+'/docs.json',JSON.stringify(out)); await b.close()
