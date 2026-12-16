(function(root){
'use strict';
const nonempty=v=>typeof v==='string'&&v.trim().length>0;
function validDate(v){
 if(!nonempty(v))return false;
 const iso=/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;
 if(iso.test(v)){const d=new Date(v.slice(0,10)+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v.slice(0,10)&&Number.isFinite(Date.parse(v));}
 if(!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} (?:GMT|[+-]\d{4})$/.test(v))return false;
 const d=new Date(v);if(!Number.isFinite(+d))return false; const offset=v.endsWith('GMT')?0:(v.slice(-5,-4)==='-'?-1:1)*(Number(v.slice(-4,-2))*60+Number(v.slice(-2))); if(Math.abs(offset)>14*60||(!v.endsWith('GMT')&&Number(v.slice(-2))>=60))return false; return new Date(+d+offset*60000).toUTCString().slice(0,25)===v.slice(0,25);
}
function validURL(v){try{return nonempty(v)&&['https:','http:'].includes(new URL(v).protocol);}catch{return false;}}
function validStory(s){return !!s&&typeof s==='object'&&!Array.isArray(s)&&(nonempty(s.id)||Number.isSafeInteger(s.id))&&(nonempty(s.title_ar)||nonempty(s.original_title))&&validDate(s.published_at)&&validURL(s.article_url);}
function validateFeed(data){if(!data||!Array.isArray(data.items))return {ok:false,invalidIndices:[]};const invalidIndices=[];data.items.forEach((s,i)=>{if(!validStory(s))invalidIndices.push(i);});return {ok:!invalidIndices.length,invalidIndices};}
function accepts(candidate,previous){return validateFeed(candidate).ok&&(candidate.items.length>0||!validateFeed(previous).ok||!previous.items.length);}
const api={validStory,validateFeed,accepts};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ZamenValidation=api;
})(globalThis);
