import {micromark} from 'micromark';
import {gfm} from 'micromark-extension-gfm';
import {gfmHtml} from 'micromark-extension-gfm';
export function render(source:string){return micromark(source.replace(/asset:([a-f0-9]{64})/g,'/api/media/$1'),{extensions:[gfm()],htmlExtensions:[gfmHtml()],allowDangerousHtml:false})}
