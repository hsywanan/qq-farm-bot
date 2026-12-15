import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require=createRequire(import.meta.url), ts=require('typescript')
function load(file, dependencies={}) {
 const source=readFileSync(new URL(file,import.meta.url),'utf8')
 const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 const module={exports:{}}
 new Function('require','module','exports',outputText)(id=>dependencies[id],module,module.exports)
 return module.exports
}
const palettes=load('../src/ui/theme-palette.ts')
const naive=load('../src/ui/naive-theme.ts',{'./theme-palette':palettes})
function luminance(hex) {
 const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
 return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722
}
test('theme accents keep CSS tokens, primary buttons and switches consistent in both appearances',()=>{
 for(const [accent,palette] of Object.entries(palettes.themePalettes)) for(const dark of [false,true]) {
  const tokens=palettes.paletteVariables(accent,dark),theme=naive.createNaiveThemeOverrides(dark,accent)
  assert.equal(theme.common.primaryColor,tokens['--ui-primary-fill'])
  assert.equal(theme.Switch.railColorActive,palette.fill)
  assert.equal(tokens['--ui-primary'],dark?palette.text:palette.fill)
  assert.ok((1.05)/(luminance(palette.fill)+.05)>=4.5,accent+' requires readable white button text')
 }
})
test('invalid stored accents fall back to the default green',()=>{
 for(const value of [null,undefined,'unknown','__proto__','constructor']) assert.equal(palettes.resolveThemeAccent(value),'green')
 assert.equal(palettes.resolveThemeAccent('blue'),'blue')
})
