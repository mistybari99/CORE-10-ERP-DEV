import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const css=readFileSync(new URL('../web/app.css', import.meta.url),'utf8');
const tokens=block=>Object.fromEntries([...block.matchAll(/--([a-z]+):#([0-9a-f]{3,6});/gi)]
  .map(([,name,hex])=>[name,hex]));
function luminance(hex) {
  assert.ok(hex);
  const rgb=(hex.length===3 ? hex.replace(/./g,'$&$&') : hex).match(/../g)
    .map(x=>parseInt(x,16)/255).map(x=>x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
}
test('Design System 01 · normal text and all five status pairs meet AA in both palettes',()=>{
  const light=tokens(css.match(/:root\s*\{([^}]+)\}/)[1]);
  const dark=tokens(css.match(/\.ap-night\)\{([^}]+)\}/)[1]);
  for(const palette of [light,{...light,...dark}]) {
    for(const [text,background] of [['ink','surface'],['muted','canvas'],['muted','surface'],
      ['positive','success'],['link','soft'],['warn','caution'],['muted','soft'],['danger','error'],
      ['link','surface'],['danger','surface'],['white','action'],['white','navy']]){
      const [a,b]=[text,background].map(k=>luminance(k==='white'?'fff':palette[k])).sort((x,y)=>y-x);
      assert.ok((a+.05)/(b+.05)>=4.5,text+' on '+background);
    }
  }
});
test('Design System 01 · local assets, short optional motion and bounded stylesheet',()=>{
  assert.doesNotMatch(css,/@import|url\s*\(/i);
  assert.match(css,/prefers-reduced-motion:no-preference/);
  assert.ok(Number(css.match(/--motion:(\d+)ms/)[1])<=200);
  assert.ok(Buffer.byteLength(css)<36*1024);
});
