'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const names={random:'Random',checkerboard:'Checkerboard',vertical_stripes:'Vertical stripes','2x2_block_checkerboard':'2 × 2 blocks',quadrant:'Quadrant',half_split:'Half split'};
const colors={random:'#486ca0',checkerboard:'#197657',vertical_stripes:'#9b6c23','2x2_block_checkerboard':'#835b9f',quadrant:'#b35135',half_split:'#3c8794'};
const keys=Object.keys(names), scales=[.01,.05,.1,.2,.3,.5,1,2.625], extraColors=['#905850','#63869b','#647731','#956392','#b7853b','#4a7774'];
const defaults={acquisition:[15.31,4.84],inoculation:[1.34,.42],gamma:[1/30,1/30],rho:[0,0],sigma:.45,omega:.19,clearance:19.37,yield_healthy:[31,25],yield_infected:[3.1,2.1]};
const initialSettings={a:.2,m:5,i0:5,seed:20260824,runs:5,paired:false,layouts:['checkerboard','random','half_split']};
const copy=o=>JSON.parse(JSON.stringify(o)), mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const sd=a=>{const m=mean(a);return a.length>1?Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1)):0};
const pct=x=>x==null?'N/A':x.toFixed(1)+'%', num=(x,d=2)=>x==null?'N/A':x.toFixed(d), fmtScale=a=>a===.2?'0.20':String(a), fmtDay=x=>Number(x.toFixed(3)).toString();
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const stateColors=['#e9eee6','#f3be6a','#b94738'], varietyColor=v=>v?'#346c99':'#7ea995';
const rgbMix=t=>'rgb('+[241,245,233].map((v,i)=>Math.round(v+([185,71,56][i]-v)*t)).join(',')+')';
const countR=map=>map.reduce((s,v)=>s+v,0), same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
let geometry,result,worker,ready=false,busy=false,mode='infection',series='all',day=60,playing=null,agg={},snapshots=new WeakMap(),mapCache={};
let N=10,spacing=1,duration=300,params=copy(defaults),customScale=null,selected=new Set(initialSettings.layouts);
let fieldSpec=null,customPatterns=null,geoRequest=0,geometryBusy=false,varietyNames=['SUSC','RES'];
const vNames=o=>o?.varietyNames||['SUSC','RES'];
const rowsFor=o=>o.field?.rows||o.N, colsFor=o=>o.field?.cols||o.N;
const positionsFor=o=>o.field?o.field.mask.flatMap((v,i)=>v?[i]:[]):Array.from({length:o.N*o.N},(_,i)=>i);
const plantTotal=o=>o.field?o.field.mask.reduce((a,b)=>a+b,0):o.N*o.N;
const activeOpts=()=>({N,field:fieldSpec});
const activePositions=()=>positionsFor(activeOpts());
const currentMaps=()=>fieldSpec?customPatterns:geometry.maps[N];
const dimensionKey=()=>fieldSpec?'mask:'+fieldSpec.rows+'x'+fieldSpec.cols+':'+fieldSpec.mask.join(''):String(N);
const shapeLabel=o=>rowsFor(o)+' × '+colsFor(o)+(o.field&&plantTotal(o)!==rowsFor(o)*colsFor(o)?' (masked)':'');
let customsBySize={},savedShapes=[];
try{const saved=JSON.parse(localStorage.getItem('cropmix-designs-v2')||'{}');for(const [key,value] of Object.entries(saved)){let m=Number(key)**2;const match=key.match(/^mask:(\d+)x(\d+):([01]+)$/);if(match){if(Number(match[1])*Number(match[2])!==match[3].length)continue;m=[...match[3]].filter(x=>x==='1').length}if(!Number.isInteger(m)||m<2||m>10000)continue;const ds=Object.entries(value||{}).filter(([k,v])=>/^custom_[a-z0-9]+$/.test(k)&&typeof v?.name==='string'&&v.name.length>0&&v.name.length<=40&&Array.isArray(v.map)&&v.map.length===m&&v.map.every(x=>x===0||x===1)).slice(0,6);customsBySize[key]=Object.fromEntries(ds)}const vn=JSON.parse(localStorage.getItem('cropmix-variety-names')||'null');if(Array.isArray(vn)&&vn.length===2&&vn.every(v=>typeof v==='string'&&v.trim()&&v.length<=24)&&vn[0].toLowerCase()!==vn[1].toLowerCase())varietyNames=vn}catch{}
const customs=()=>customsBySize[dimensionKey()]||(customsBySize[dimensionKey()]={});
try{const old=JSON.parse(localStorage.getItem('cropmix-geometries')||'[]');if(Array.isArray(old))savedShapes=old.filter(s=>s&&Number.isInteger(s.rows)&&Number.isInteger(s.cols)&&s.rows>=2&&s.rows<=100&&s.cols>=2&&s.cols<=100&&Array.isArray(s.mask)&&s.mask.length===s.rows*s.cols&&s.mask.every(v=>v===0||v===1)&&countR(s.mask)>=2&&countR(s.mask)<=1600).slice(0,8)}catch{}
const persist=()=>{try{localStorage.setItem('cropmix-designs-v2',JSON.stringify(customsBySize));localStorage.setItem('cropmix-variety-names',JSON.stringify(varietyNames));localStorage.setItem('cropmix-geometries',JSON.stringify(savedShapes))}catch{setError('Local storage is full. Export results to retain your layouts.')}};
const layoutName=(k,o=result?.opts)=>o?.customs?.[k]?.name||names[k]||k;
const color=k=>colors[k]||extraColors[Math.max(0,Object.keys(result?.opts.customs||{}).indexOf(k))%6];
const actualDay=(i=day,o=result.opts)=>i===60?o.duration:i*(o.duration/60);
function setError(message){$('#error').textContent=message||'';$('#error').hidden=!message}
function setStatus(message){$('#status').textContent=message}
function signature(o){return JSON.stringify([o.N,o.field||null,vNames(o),o.spacing,o.duration,o.a,o.m,o.i0,o.seed,o.runs,o.paired,[...o.layouts].sort(),Object.entries(o.customs||{}).sort(),Object.entries(o.params).sort()])}
function getScale(){return customScale??scales[Number($('#scale').value)]}
function getOpts(){
 const seed=$('#seed').value.trim(), n=Number(seed),m=Number($('#mValue').value),i0=Number($('#i0Value').value),runs=Number($('#runs').value),a=getScale();
 if(!/^\d{1,10}$/.test(seed)||!Number.isInteger(n)||n>2147483647)throw Error('Master seed must be a whole number from 0 to 2147483647.');
 if(!$('#mValue').value||!Number.isInteger(m)||m<1||m>100)throw Error('Vectors per plant must be a whole number from 1 to 100.');
 const M=plantTotal(activeOpts());if(!$('#i0Value').value||!Number.isInteger(i0)||i0<0||i0>M)throw Error('Initially infectious must be a whole number from 0 to '+M+'.');
 if(a/spacing<.01-1e-14||a/spacing>20+1e-14)throw Error('Dispersal scale / spacing must be between 0.01 and 20. Adjust the scale or Advanced parameters.');
 const layouts=[...selected];if(!layouts.length)throw Error('Select at least one layout.');
 if(M*runs*layouts.length>600000)throw Error('Reduce runs or selected layouts to stay within the browser memory limit.');
 return {N,...(fieldSpec?{field:copy(fieldSpec)}:{}),varietyNames:varietyNames.slice(),spacing,duration,params:copy(params),a,m,i0,seed:n,runs,paired:$('#paired').checked,layouts,customs:Object.fromEntries(layouts.filter(k=>customs()[k]).map(k=>[k,copy(customs()[k])]))};
}
function syncInputs(){
 if(!geometry)return;
 const M=plantTotal(activeOpts()),a=getScale(),ratio=a/spacing;
 $('#fieldSize').value=fieldSpec?'custom':N;$('#fieldSize').querySelector('[value=custom]').hidden=!fieldSpec;$('#geometryHint').textContent=fieldSpec?shapeLabel(activeOpts())+' · '+M+' plants':'Rectangles and irregular shapes.';$('#plantCount').textContent=M.toLocaleString('en-US')+' plants';$('#spacingLabel').textContent=spacing+' m spacing';
 $('#scaleValue').textContent=fmtScale(a)+' m'+(customScale!==null?' (custom)':'');$('#scale').disabled=customScale!==null;
 const kr=fieldSpec?undefined:Object.keys(geometry.diagnostics[N]).find(x=>Math.abs(Number(x)-ratio)<1e-13);
 const step=result&&result.opts.N===N&&same(result.opts.field||null,fieldSpec)&&result.opts.a===a&&result.opts.spacing===spacing?result.kernel.meanStep:kr!==undefined?geometry.diagnostics[N][kr].meanStep*spacing:null;
 $('#stepValue').textContent=step==null?'Computed on run':step.toFixed(3)+' m';
 $('#selectedCount').textContent=selected.size+' / '+(keys.length+Object.keys(customs()).length);
 $$('.layout-choice').forEach(el=>el.setAttribute('aria-pressed',String(selected.has(el.dataset.key))));
 for(const id of ['m','i0'])$$('#'+id+' button').forEach(el=>el.setAttribute('aria-pressed',String(Number(el.dataset.value)===Number($('#'+id+'Value').value))));
 $('#i0Value').max=M;$('#initialShare').textContent=pct(Number($('#i0Value').value)*100/M)+' of plants';
 const limit=Math.min(200,Math.floor(600000/(M*Math.max(1,selected.size))));
 const options=[...$('#runs').options];options.forEach(o=>o.disabled=Number(o.value)>limit);
 if(Number($('#runs').value)>limit)$('#runs').value=options.filter(o=>!o.disabled).at(-1).value;
 const runs=Number($('#runs').value),m=Number($('#mValue').value),load=M*runs*selected.size*m*duration;
 let notes=[];
 if(M>100)notes.push('Larger fields require more computation. Start with 1 to 5 runs per layout.');if(fieldSpec)notes.push('Custom geometry requires preparation of the movement kernel.');
 if(limit<200)notes.push('Runs are limited to '+options.filter(o=>!o.disabled).at(-1).value+' per layout at this comparison size.');
 if(load>30000000)notes.push('This is a heavy run. Consider fewer layouts, runs or days.');
 $('#runtimeNote').textContent=notes.join(' ');$('#runtimeNote').hidden=!notes.length;
 $('#advancedState').textContent=spacing===1&&duration===300&&customScale===null&&Object.keys(defaults).every(k=>same(defaults[k],params[k]))?'Default CBSD parameters':'Custom parameters active';
 $('#conditionTitle').textContent='Field conditions';
 $('#conditions').textContent=M.toLocaleString('en-US')+' plants · '+duration+' days · '+spacing+' m spacing';
 let valid=true,changed=true;
 try{const o=getOpts();changed=!result||signature(o)!==signature(result.opts);if(!busy)setError('')}catch(e){valid=false;setError(e.message)}
 $('#run').disabled=!ready||busy||geometryBusy||!currentMaps()||!valid;
 $('#fields').disabled=busy;$('#reset').disabled=busy;$('#newDesign').disabled=geometryBusy||!currentMaps()||Object.keys(customs()).length>=6;$('#geometryOpen').disabled=!ready||busy||geometryBusy;
 $('#changed').hidden=!result||!changed;
}
function drawGrid(canvas,map,shape,styleFn,marks=false){
 const rows=typeof shape==='number'?shape:rowsFor(shape),cols=typeof shape==='number'?shape:colsFor(shape),pos=typeof shape==='number'?null:positionsFor(shape);
 const cell=Math.max(4,Math.floor(520/Math.max(rows,cols)));canvas.width=cols*cell;canvas.height=rows*cell;
 const c=canvas.getContext('2d');c.fillStyle='#d3d9d7';c.fillRect(0,0,canvas.width,canvas.height);
 const gap=Math.max(rows,cols)<=40?1:0;
 c.fillStyle='#fff';
 for(let j=0;j<map.length;j++){
  const p=pos?pos[j]:j,x=p%cols*cell,y=Math.floor(p/cols)*cell;c.fillStyle=styleFn?styleFn(j):varietyColor(map[j]);c.fillRect(x,y,cell-gap,cell-gap);
  if(marks&&map[j]){c.fillStyle='rgba(25,60,78,.75)';c.fillRect(x+Math.max(0,cell-1-Math.ceil(cell*.18)),y+1,Math.max(1,Math.ceil(cell*.18)),Math.max(1,Math.ceil(cell*.18)))}
 }
}
function setupChoices(){
 if(!currentMaps()){$('#choices').textContent='Preparing layouts…';$('#customChoices').innerHTML='';syncInputs();return}
 const choice=(k,name)=>'<button type="button" class="layout-choice" data-key="'+k+'" aria-pressed="false"><canvas class="mini-canvas" aria-hidden="true"></canvas><span>'+esc(name)+'</span><span class="mark">✓</span></button>';
 $('#choices').innerHTML=keys.map(k=>choice(k,names[k])).join('');
 $('#customChoices').innerHTML=Object.entries(customs()).map(([k,v])=>'<div class="custom-entry">'+choice(k,v.name)+'<button type="button" class="edit-layout" data-edit="'+k+'" aria-label="Edit '+esc(v.name)+'">Edit</button></div>').join('');
 for(const el of $$('.layout-choice')){
  const k=el.dataset.key;drawGrid(el.querySelector('canvas'),currentMaps()[k]||customs()[k].map,activeOpts());
  el.onclick=()=>{if(selected.has(k)){if(selected.size===1){setError('Keep at least one layout selected.');return}selected.delete(k)}else selected.add(k);syncInputs()};
 }
 $$('[data-edit]').forEach(el=>el.onclick=()=>openDesigner(el.dataset.edit));
 syncInputs();
}
function reset(){
 N=10;fieldSpec=null;customPatterns=null;geometryBusy=false;geoRequest++;varietyNames=['SUSC','RES'];spacing=1;duration=300;params=copy(defaults);customScale=null;selected=new Set(initialSettings.layouts);$('#mValue').value=5;$('#i0Value').value=5;$('#scale').value=3;$('#seed').value=initialSettings.seed;$('#runs').value=5;$('#paired').checked=false;setupChoices();
}
function yieldAt(r,t,o,ns,nr){const p=o.params;return ((ns-r.susc[t])*p.yield_healthy[0]+r.susc[t]*p.yield_infected[0]+(nr-r.res[t])*p.yield_healthy[1]+r.res[t]*p.yield_infected[1])/(ns+nr)}
function makeAggregate(k,r,out){
 const o=out.opts,reps=r.reps,M=out.maps[k].length,nr=countR(out.maps[k]),ns=M-nr;
 const potential=(ns*o.params.yield_healthy[0]+nr*o.params.yield_healthy[1])/M;
 const data={};for(const kind of ['all','susc','res','vectors','yield']){
  const prop={all:'incidence',susc:'susc',res:'res',vectors:'vectors'}[kind],den={all:M,susc:ns,res:nr,vectors:M*o.m}[kind];
  if(kind!=='yield'&&!den){data[kind]=null;continue}
  data[kind]=Array.from({length:61},(_,t)=>{const a=reps.map(x=>kind==='yield'?yieldAt(x,t,o,ns,nr):x[prop][t]*100/den);const mid=mean(a),s=sd(a);return {mean:mid,lo:Math.max(0,mid-s),hi:kind==='yield'?mid+s:Math.min(100,mid+s)}})
 }
 const finals=reps.map(x=>x.incidence[60]*100/M),ys=reps.map(x=>x.yieldTHa),y=mean(ys);
 return {data,ns,nr,final:mean(finals),mcse:reps.length>1?sd(finals)/Math.sqrt(reps.length):null,yield:y,yieldMCSE:reps.length>1?sd(ys)/Math.sqrt(reps.length):null,potential,loss:potential===0?null:100*(potential-y)/potential,susc:data.susc?.[60].mean??null,res:data.res?.[60].mean??null};
}
function apply(r){
 stopPlaying();result=r;snapshots=new WeakMap();mapCache={};agg=Object.fromEntries(Object.entries(r.results).map(([k,v])=>[k,makeAggregate(k,v,r)]));day=60;
 $('#export').disabled=false;const o=r.opts;
 $('#scenario').textContent=shapeLabel(o)+' · a = '+fmtScale(o.a)+' m · m = '+o.m+' · I₀ = '+o.i0+' · '+o.runs+' run'+(o.runs===1?'':'s')+' per layout';
 $('#summaryMeta').textContent='Day '+o.duration+' · '+o.runs+' replicate'+(o.runs===1?'':'s');
 $('#durationEnd').textContent=' / '+o.duration;renderMaps();renderChart();renderSummary();renderYield();syncInputs();
}
function stateAt(r,j,t,o=result.opts){
 if(r.snapshots){let b=snapshots.get(r);if(!b){b=Uint8Array.from(atob(r.snapshots),c=>c.charCodeAt(0));snapshots.set(r,b)}return (b[t*Math.ceil(r.final.length/4)+(j>>2)]>>(2*(j%4)))&3}
 const time=actualDay(t,o);return r.infectiousAt[j]>=0&&r.infectiousAt[j]<=time?2:r.latentAt[j]>=0&&r.latentAt[j]<=time?1:0;
}
function mapData(k,j){
 const reps=result.results[k].reps,counts=[0,0,0];for(const r of reps)counts[stateAt(r,j,day)]++;
 return {v:result.maps[k][j],s:counts[0]/reps.length,l:counts[1]/reps.length,i:counts[2]/reps.length,state:counts.indexOf(1)};
}
function renderMaps(){
 if(!result)return;const o=result.opts,n=o.runs,vn=vNames(o);
 $('#currentDay').value=fmtDay(actualDay());$('#day').value=day;$('#day').setAttribute('aria-valuetext','Day '+fmtDay(actualDay()));
 $('#maps').innerHTML=Object.keys(result.results).map(k=>'<article class="map-card"><div class="map-title"><span class="series-dot" style="background:'+color(k)+'"></span>'+esc(layoutName(k))+'</div><div class="map-stat"><strong>'+pct(agg[k].data.all[day].mean)+'</strong><span>infectious at day '+fmtDay(actualDay())+'</span></div><canvas class="grid-canvas" data-map="'+esc(k)+'" role="img" aria-label="'+esc(layoutName(k))+' field map, infectious fraction '+pct(agg[k].data.all[day].mean)+'"></canvas><div class="map-foot"><span>'+agg[k].ns.toLocaleString('en-US')+' '+esc(vn[0])+' / '+agg[k].nr.toLocaleString('en-US')+' '+esc(vn[1])+'</span><span>'+n+' run'+(n>1?'s':'')+'</span></div></article>').join('');
 for(const el of $$('.grid-canvas')){
  const k=el.dataset.map,map=result.maps[k];
  drawGrid(el,map,o,mode==='variety'?null:j=>{const d=mapData(k,j);return n===1?stateColors[d.state]:rgbMix(d.i)},mode==='infection');
 }
 const sw=(c,l)=>'<span class="item"><span class="swatch" style="background:'+c+'"></span>'+l+'</span>';
 $('#legend').innerHTML=mode==='variety'?sw(varietyColor(0),esc(vn[0]))+sw(varietyColor(1),esc(vn[1])):n===1?sw(stateColors[0],'Uninfected')+sw(stateColors[1],'Latent')+sw(stateColors[2],'Infectious')+'<span>Mark = '+esc(vn[1])+' plant</span>':'<span class="item">0% <span class="gradient"></span> 100% infectious probability</span><span>Mark = '+esc(vn[1])+' plant</span><span>Hover over a plant for infection-state probabilities.</span>';
 if(o.field&&plantTotal(o)<rowsFor(o)*colsFor(o))$('#legend').innerHTML+=sw('#d3d9d7','Empty site');
}
function renderChart(){
 if(!result)return;
 const box=$('#chart'),width=760,height=280,left=50,right=16,top=12,bottom=38,harvest=result.opts.duration,x=t=>left+t/60*(width-left-right);
 const vn=vNames(result.opts);$('[data-series=susc]').textContent=vn[0];$('[data-series=res]').textContent=vn[1];
 const visible=Object.keys(agg).filter(k=>agg[k].data[series]);
 const max=series==='yield'?Math.max(1,Math.ceil(Math.max(0,...visible.map(k=>Math.max(...agg[k].data[series].map(t=>t.hi))))/5)*5):100;
 const y=v=>height-bottom-v/max*(height-top-bottom),paths=[],parts=[];
 for(let i=0;i<=4;i++){const v=i*max/4;parts.push('<line x1="'+left+'" y1="'+y(v)+'" x2="'+(width-right)+'" y2="'+y(v)+'" stroke="#e1e9e3"/><text x="'+(left-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+(series==='yield'?fmtDay(v):v+'%')+'</text>')}
 for(let t=0;t<=60;t+=10)parts.push('<text x="'+x(t)+'" y="'+(height-19)+'" text-anchor="middle">'+fmtDay(actualDay(t))+'</text>');
 parts.push('<text x="'+(width/2)+'" y="'+(height-3)+'" text-anchor="middle">Days after introduction'+(series==='yield'?' · harvest yield (t/ha)':'')+'</text>');
 for(const k of visible){const a=agg[k].data[series],list=field=>a.map((v,i)=>x(i).toFixed(2)+','+y(v[field]).toFixed(2));if(result.opts.runs>1)paths.push('<polygon points="'+list('hi').concat(list('lo').reverse()).join(' ')+'" fill="'+color(k)+'" fill-opacity=".08"/>')}
 for(const k of visible){const a=agg[k].data[series];paths.push('<polyline points="'+a.map((v,i)=>x(i).toFixed(2)+','+y(v.mean).toFixed(2)).join(' ')+'" fill="none" stroke="'+color(k)+'" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>')}
 const cursor=x(day);paths.push('<line x1="'+cursor+'" x2="'+cursor+'" y1="'+top+'" y2="'+y(0)+'" stroke="#70857b" stroke-dasharray="4 4"/>');
 for(const k of visible)paths.push('<circle cx="'+cursor+'" cy="'+y(agg[k].data[series][day].mean)+'" r="4" fill="'+color(k)+'" stroke="white" stroke-width="1.5"/>');
 box.innerHTML='<g font-size="12" font-family="Inter, sans-serif" fill="#62756b">'+parts.join('')+'</g>'+paths.join('');
 $('#chartLegend').innerHTML=Object.keys(agg).map(k=>'<span class="item"><span class="series-dot" style="background:'+color(k)+'"></span>'+esc(layoutName(k))+' · '+(agg[k].data[series]?(series==='yield'?num(agg[k].data[series][day].mean)+' t/ha':pct(agg[k].data[series][day].mean)):'N/A (variety absent)')+'</span>').join('');
 $('#chartSubtitle').textContent=({all:'Infectious fraction · all plants',susc:'Infectious fraction · '+vn[0],res:'Infectious fraction · '+vn[1],vectors:'Viruliferous vector fraction',yield:'Expected yield if harvested at this day'})[series]+' · day '+fmtDay(actualDay());
 box.setAttribute('aria-label',$('#chartSubtitle').textContent+' over '+harvest+' days');
 $('#chartNote').textContent=result.opts.runs>1?'Shaded areas show mean ± 1 standard deviation across replicates'+(series==='yield'?', clipped at zero.':', clipped to 0 and 100%.'):'One stochastic realisation. Select more runs to estimate variation.';
}
function renderSummary(){
 $('#summaryVar0').textContent=vNames(result.opts)[0];$('#summaryVar1').textContent=vNames(result.opts)[1];
 $('#summary').innerHTML=Object.keys(agg).map(k=>{
 const r=agg[k], c=color(k);return '<tr><td><span class="layout-name"><span class="series-dot" style="background:'+c+'"></span>'+esc(layoutName(k))+'</span></td><td class="incidence-cell">'+pct(r.final)+'<div class="bar"><span style="width:'+r.final+'%;background:'+c+'"></span></div></td><td>'+num(r.mcse)+'</td><td>'+pct(r.susc)+'</td><td>'+pct(r.res)+'</td><td>'+num(r.yield)+'</td></tr>'}).join('');
}
function renderYield(){
 $('#yieldMeta').textContent='Day '+result.opts.duration+' · mean of '+result.opts.runs+' replicate'+(result.opts.runs===1?'':'s')+' per layout';
 const max=Math.max(1,...Object.values(agg).flatMap(r=>[r.yield,r.potential]));
 $('#yieldCards').innerHTML=Object.entries(agg).map(([k,r])=>'<article class="yield-card"><div class="yield-title"><span class="series-dot" style="background:'+color(k)+'"></span>'+esc(layoutName(k))+'</div><div class="yield-stats"><strong>'+num(r.yield)+'</strong><span>t/ha</span></div><div class="yield-track" aria-label="Disease-free potential '+num(r.potential)+' tonnes per hectare"><span style="width:'+r.potential/max*100+'%;background:#becdc3"></span></div><div class="yield-track" aria-label="Harvest yield '+num(r.yield)+' tonnes per hectare"><span style="width:'+r.yield/max*100+'%"></span></div><div class="yield-detail"><span>Potential</span><b>'+num(r.potential)+' t/ha</b></div><div class="yield-detail"><span>Yield loss</span><b>'+pct(r.loss)+'</b></div><div class="yield-detail"><span>Yield MCSE</span><b>'+num(r.yieldMCSE)+(r.yieldMCSE==null?'':' t/ha')+'</b></div></article>').join('');
}
function updateDay(v){day=Math.min(60,Math.max(0,Math.round(v)));renderMaps();renderChart()}
function stopPlaying(){if(playing!==null){clearInterval(playing);playing=null}$('#play').textContent='▶';$('#play').setAttribute('aria-label','Play timeline')}
function startWorker(){
 ready=false;syncInputs();setStatus('Loading Python and importing Cropmix 0.2.0…');
 worker=new Worker('worker.release-05ba97af415419d1.js');
 worker.onmessage=({data})=>{
  if(data.type==='ready'){if(data.abi!=='cropmix-browser-4'){ready=false;worker.terminate();setStatus('Engine interrupted.');syncInputs();setError('Incompatible Cropmix simulation engine. Reload the page to load the current release.');$('#cancel').textContent='Reload engine';$('#cancel').hidden=false;return}ready=true;setStatus('Cropmix '+data.version+' ready.');if(fieldSpec&&!customPatterns)requestGeometry();else syncInputs()}
  else if(data.type==='geometry'&&data.requestId===geoRequest){customPatterns=data.maps;geometryBusy=false;setupChoices();setStatus('Cropmix ready.')}
  else if(data.type==='stage')setStatus(data.message)
  else if(data.type==='progress'){$('#progress').value=data.done/data.total;setStatus('Completed '+data.done+' / '+data.total+' replicates…')}
  else if(data.type==='result'){busy=false;$('#progress').hidden=true;$('#cancel').hidden=true;apply(data.result);{const total=result.opts.runs*result.opts.layouts.length;setStatus('Finished '+total+' replicate'+(total===1?'':'s')+'. Results are ready to export.')};syncInputs()}
  else if(data.type==='loadError'||data.type==='error'){busy=false;geometryBusy=false;if(data.type==='loadError')ready=false;$('#progress').hidden=true;$('#cancel').hidden=true;setStatus('Simulation interrupted.');syncInputs();setError(data.error);if(!ready){$('#cancel').textContent='Reload engine';$('#cancel').hidden=false}}
 };
 worker.onerror=e=>{busy=false;ready=false;$('#progress').hidden=true;setStatus('Engine interrupted.');$('#cancel').textContent='Reload engine';$('#cancel').hidden=false;syncInputs();setError('Could not initialise the simulation worker. '+(e.message||'Try reloading the engine.'))};
}
function run(e){
 e.preventDefault();if(!ready||busy||geometryBusy)return;
 let o;try{o=getOpts()}catch(err){setError(err.message);return}
 stopPlaying();setError('');busy=true;$('#progress').value=0;$('#progress').hidden=false;$('#cancel').textContent='Cancel run';$('#cancel').hidden=false;setStatus('Running '+o.runs*o.layouts.length+' replicates…');syncInputs();worker.postMessage(o)
}
// Geometry-aware brush and field editor.
let draft,editKey=null,paint=0,history=[],cursor=0,drawing=false,last=-1,brush=1,designPos=[],designIndex=new Map();
const bounds=(p,rows,cols,b)=>{const w=Math.min(b,cols),h=Math.min(b,rows),x=Math.max(0,Math.min(cols-w,p%cols-Math.floor((w-1)/2))),y=Math.max(0,Math.min(rows-h,Math.floor(p/cols)-Math.floor((h-1)/2)));return {x,y,w,h}};
function brushCells(p,rows,cols,b,fn){const {x,y,w,h}=bounds(p,rows,cols,b);for(let r=y;r<y+h;r++)for(let c=x;c<x+w;c++)fn(r*cols+c)}
function outline(c,p,rows,cols,b){const {x,y,w,h}=bounds(p,rows,cols,b),ctx=c.getContext('2d'),size=c.width/cols;ctx.strokeStyle='#142a25';ctx.lineWidth=Math.max(1,size*.08);ctx.strokeRect(x*size+.7,y*size+.7,w*size-1.4,h*size-1.4)}
function cellAt(e,el,rows,cols=rows){const r=el.getBoundingClientRect();return Math.max(0,Math.min(rows-1,Math.floor((e.clientY-r.top)/r.height*rows)))*cols+Math.max(0,Math.min(cols-1,Math.floor((e.clientX-r.left)/r.width*cols)))}
function line(a,b,cols,fn){let x=a%cols,y=Math.floor(a/cols),tx=b%cols,ty=Math.floor(b/cols),dx=Math.abs(tx-x),dy=-Math.abs(ty-y),sx=x<tx?1:-1,sy=y<ty?1:-1,err=dx+dy;while(true){fn(y*cols+x);if(x===tx&&y===ty)break;const e=2*err;if(e>=dy){err+=dy;x+=sx}if(e<=dx){err+=dx;y+=sy}}}
function moveCursor(p,key,rows,cols){let x=p%cols,y=Math.floor(p/cols);if(key==='ArrowLeft')x=Math.max(0,x-1);if(key==='ArrowRight')x=Math.min(cols-1,x+1);if(key==='ArrowUp')y=Math.max(0,y-1);if(key==='ArrowDown')y=Math.min(rows-1,y+1);return y*cols+x}
function nameDraft(){return [$('#variety0').value.trim(),$('#variety1').value.trim()]}
function openDesigner(k=null){
 if(!currentMaps())return;
 editKey=k;draft=copy(k?customs()[k].map:currentMaps().checkerboard);history=[];designPos=activePositions();designIndex=new Map(designPos.map((p,i)=>[p,i]));cursor=designPos[0];paint=0;drawing=false;last=-1;brush=1;
 $('#brushSize').value=1;$('#variety0').value=varietyNames[0];$('#variety1').value=varietyNames[1];
 $('#designName').value=k?customs()[k].name:'Custom layout '+(Object.keys(customs()).length+1);$('#designPreset').value='checkerboard';$('#deleteDesign').hidden=!k;$('#designTitle').textContent=k?'Edit field layout':'Design a field';
 $('#designer').showModal();refreshDesign();
}
function refreshDesign(){
 const c=$('#designCanvas'),nr=countR(draft),ns=draft.length-nr,o=activeOpts(),vn=nameDraft().map((v,i)=>v||'Variety '+(i+1));
 drawGrid(c,draft,o);if(document.activeElement===c||drawing||c.matches(':hover'))outline(c,cursor,rowsFor(o),colsFor(o),brush);
 $('#designCounts').innerHTML='<div class="split"><b>'+esc(vn[0])+'</b><span>'+ns+' · '+pct(ns*100/draft.length)+'</span></div><div class="mix-bar"><span style="width:'+ns*100/draft.length+'%;background:'+varietyColor(0)+'"></span><span style="width:'+nr*100/draft.length+'%;background:'+varietyColor(1)+'"></span></div><div class="split"><b>'+esc(vn[1])+'</b><span>'+nr+' · '+pct(nr*100/draft.length)+'</span></div>';
 $('#paintName0').textContent=vn[0];$('#paintName1').textContent=vn[1];$('#designPreset').querySelector('[value=allS]').textContent='All '+vn[0];$('#designPreset').querySelector('[value=allR]').textContent='All '+vn[1];
 const ix=designIndex.get(cursor);
 $('#designCursor').textContent='Row '+(Math.floor(cursor/colsFor(o))+1)+' · column '+(cursor%colsFor(o)+1)+' · '+(ix===undefined?'Empty site':vn[draft[ix]]);
 $('#balanceDesign').textContent=draft.length%2?'Balance varieties':'Balance 50:50';$('#undoDesign').disabled=!history.length;$$('[data-paint]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.paint)===paint)));
}
function remember(){history.push(draft.slice());if(history.length>20)history.shift()}
function stamp(p){let o=activeOpts();brushCells(p,rowsFor(o),colsFor(o),brush,i=>{const ix=designIndex.get(i);if(ix!==undefined)draft[ix]=paint})}
$('#newDesign').onclick=()=>openDesigner();
$('#loadDesign').onclick=()=>{remember();const k=$('#designPreset').value;draft=k==='allS'||k==='allR'?Array(draft.length).fill(k==='allR'?1:0):copy(currentMaps()[k]);refreshDesign()};
$$('[data-paint]').forEach(b=>b.onclick=()=>{paint=Number(b.dataset.paint);refreshDesign()});
$('#brushSize').onchange=e=>{brush=Number(e.target.value);refreshDesign()};
for(const id of ['variety0','variety1'])$('#'+id).oninput=()=>{for(const n of [0,1])$('#variety'+n).setCustomValidity('');refreshDesign()};
$('#undoDesign').onclick=()=>{if(history.length){draft=history.pop();refreshDesign()}};
$('#invertDesign').onclick=()=>{remember();draft=draft.map(v=>1-v);refreshDesign()};
$('#balanceDesign').onclick=()=>{const d=countR(draft)-Math.floor(draft.length/2);if(!d)return;remember();const excess=d>0?1:0;const indices=draft.flatMap((v,i)=>v===excess?[i]:[]);for(let j=0;j<Math.abs(d);j++)draft[indices[Math.floor(j*indices.length/Math.abs(d))]]=1-excess;refreshDesign()};
const canvas=$('#designCanvas');
canvas.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();canvas.focus();canvas.setPointerCapture(e.pointerId);remember();drawing=true;let o=activeOpts();cursor=last=cellAt(e,canvas,rowsFor(o),colsFor(o));stamp(cursor);refreshDesign()};
canvas.onpointermove=e=>{if(!draft)return;let o=activeOpts();cursor=cellAt(e,canvas,rowsFor(o),colsFor(o));if(drawing&&cursor!==last){line(last,cursor,colsFor(o),stamp);last=cursor}refreshDesign()};
canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>{drawing=false;last=-1;if(draft)refreshDesign()};
canvas.onfocus=canvas.onblur=()=>{if(draft)refreshDesign()};
canvas.onkeydown=e=>{if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' ','Enter'].includes(e.key))return;e.preventDefault();const o=activeOpts();cursor=moveCursor(cursor,e.key,rowsFor(o),colsFor(o));if(e.key===' '||e.key==='Enter'){remember();stamp(cursor)}refreshDesign()};
$('#saveDesign').onclick=()=>{const name=$('#designName').value.trim(),vn=nameDraft();if(!name){$('#designName').focus();return}if(vn.some(v=>!v)||vn[0].toLowerCase()===vn[1].toLowerCase()){const el=$('#variety1');el.setCustomValidity('Enter two distinct variety names.');el.reportValidity();return}varietyNames=vn;const k=editKey||'custom_'+crypto.getRandomValues(new Uint32Array(2)).join('');customs()[k]={name:name.slice(0,40),map:draft.slice()};selected.add(k);$('#designer').close();setupChoices();persist()};
$('#deleteDesign').onclick=()=>{if(!editKey)return;delete customs()[editKey];selected.delete(editKey);if(!selected.size)selected.add('checkerboard');$('#designer').close();setupChoices();persist()};

// Shared planting mask. The package creates the actual Field and canonical assignments.
let geoDraft,geoPaint=0,geoBrush=1,geoCursor=0,geoHistory=[],geoDrawing=false,geoLast=-1;
function geoRefresh(){
 const {rows,cols,mask}=geoDraft,c=$('#geoCanvas'),m=countR(mask);
 drawGrid(c,mask,{N:0,field:{rows,cols,mask:Array(rows*cols).fill(1)}},j=>mask[j]?'#7ea995':'#e5e9e6');
 if(document.activeElement===c||geoDrawing||c.matches(':hover'))outline(c,geoCursor,rows,cols,geoBrush);
 $('#geoCount').textContent=m.toLocaleString('en-US')+' planting sites / '+(rows*cols).toLocaleString('en-US')+' cells';$('#geoCursor').textContent='Row '+(Math.floor(geoCursor/cols)+1)+' · column '+(geoCursor%cols+1)+' · '+(mask[geoCursor]?'Included':'Excluded');
 const resized=Number($('#geoRows').value)!==rows||Number($('#geoCols').value)!==cols;
 $('#geoUndo').disabled=!geoHistory.length;$('#geoApply').disabled=resized||m<2||m>1600;
 $('#geoError').hidden=!resized&&m>=2&&m<=1600;$('#geoError').textContent=resized?'Create the grid to apply the new dimensions.':m<2?'Include at least 2 planting sites.':'Custom geometry supports a maximum of 1,600 planting sites.';
 $$('[data-geo-paint]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.geoPaint)===geoPaint)));
}
function geoSaveUndo(){geoHistory.push(copy(geoDraft));if(geoHistory.length>20)geoHistory.shift()}
function geoStamp(p){brushCells(p,geoDraft.rows,geoDraft.cols,geoBrush,j=>geoDraft.mask[j]=geoPaint)}
$('#geometryOpen').onclick=()=>{geoDraft=fieldSpec?copy(fieldSpec):{rows:N,cols:N,mask:Array(N*N).fill(1)};geoHistory=[];geoCursor=0;geoPaint=0;geoBrush=1;$('#geoBrush').value=1;$('#geoRows').value=geoDraft.rows;$('#geoCols').value=geoDraft.cols;$('#geoSavedWrap').hidden=!savedShapes.length;$('#geoSaved').innerHTML=savedShapes.map((s,i)=>'<option value="'+i+'">'+s.rows+' × '+s.cols+' · '+countR(s.mask)+' plants'+(i===0?' (latest)':'')+'</option>').join('');$('#geometryDialog').showModal();geoRefresh()};
for(const id of ['geoRows','geoCols'])$('#'+id).oninput=()=>{if(geoDraft)geoRefresh()};
$('#geoResize').onclick=()=>{const rows=Number($('#geoRows').value),cols=Number($('#geoCols').value);if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<2||rows>100||cols<2||cols>100){$('#geoError').hidden=false;$('#geoError').textContent='Enter whole numbers between 2 and 100.';return}geoSaveUndo();geoDraft={rows,cols,mask:Array(rows*cols).fill(1)};geoCursor=0;geoRefresh()};
$('#geoLoad').onclick=()=>{const saved=savedShapes[Number($('#geoSaved').value)];if(!saved)return;geoSaveUndo();geoDraft=copy(saved);geoCursor=0;$('#geoRows').value=geoDraft.rows;$('#geoCols').value=geoDraft.cols;geoRefresh()};
$('#geoUndo').onclick=()=>{if(geoHistory.length){geoDraft=geoHistory.pop();geoCursor=0;$('#geoRows').value=geoDraft.rows;$('#geoCols').value=geoDraft.cols;geoRefresh()}};
for(const [id,v] of [['geoFull',1],['geoClear',0]])$('#'+id).onclick=()=>{geoSaveUndo();geoDraft.mask.fill(v);geoRefresh()};
$$('[data-geo-paint]').forEach(b=>b.onclick=()=>{geoPaint=Number(b.dataset.geoPaint);geoRefresh()});
$('#geoBrush').onchange=e=>{geoBrush=Number(e.target.value);geoRefresh()};
const gc=$('#geoCanvas');
gc.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();gc.focus();gc.setPointerCapture(e.pointerId);geoSaveUndo();geoDrawing=true;geoCursor=geoLast=cellAt(e,gc,geoDraft.rows,geoDraft.cols);geoStamp(geoCursor);geoRefresh()};
gc.onpointermove=e=>{if(!geoDraft)return;geoCursor=cellAt(e,gc,geoDraft.rows,geoDraft.cols);if(geoDrawing&&geoCursor!==geoLast){line(geoLast,geoCursor,geoDraft.cols,geoStamp);geoLast=geoCursor}geoRefresh()};
gc.onpointerup=gc.onpointercancel=gc.onlostpointercapture=()=>{geoDrawing=false;geoLast=-1;if(geoDraft)geoRefresh()};
gc.onfocus=gc.onblur=()=>{if(geoDraft)geoRefresh()};
gc.onkeydown=e=>{if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' ','Enter'].includes(e.key))return;e.preventDefault();geoCursor=moveCursor(geoCursor,e.key,geoDraft.rows,geoDraft.cols);if(e.key===' '||e.key==='Enter'){geoSaveUndo();geoStamp(geoCursor)}geoRefresh()};
function geometryChanged(){selected=new Set([...selected].filter(k=>keys.includes(k)||customs()[k]));if(!selected.size)selected.add('checkerboard');const max=plantTotal(activeOpts());if(Number($('#i0Value').value)>max)$('#i0Value').value=max}
function requestGeometry(){geometryBusy=true;customPatterns=null;setupChoices();setStatus('Preparing planting patterns…');worker.postMessage({type:'geometry',requestId:++geoRequest,field:fieldSpec})}
$('#geoApply').onclick=()=>{const m=countR(geoDraft.mask);if(m<2||m>1600)return;const {rows,cols}=geoDraft;$('#geometryDialog').close();if(rows===cols&&[10,20,30,50,100].includes(rows)&&m===rows*cols){N=rows;fieldSpec=null;customPatterns=null;geometryBusy=false;geoRequest++;geometryChanged();setupChoices()}else{fieldSpec=copy(geoDraft);savedShapes=[copy(geoDraft),...savedShapes.filter(s=>!same(s,geoDraft))].slice(0,8);persist();geometryChanged();requestGeometry()}};
$('#geoStandard').onclick=()=>{$('#geometryDialog').close();fieldSpec=null;customPatterns=null;geometryBusy=false;geoRequest++;geometryChanged();setupChoices()};

// Advanced settings are draft values until Apply.
const pairLabels={acquisition:['Acquisition α','per virus-free vector / day'],inoculation:['Inoculation β','per infectious vector / day'],gamma:['Latency γ','progression rate / day'],rho:['Roguing ρ','replacement rate / day'],yield_healthy:['Healthy yield','t/ha (also latent)'],yield_infected:['Infectious yield','t/ha']};
const sharedLabels={sigma:'Movement σ',omega:'Mortality ω',clearance:'Clearance r'};
$('#advancedTable').innerHTML='<b>Parameter</b><b id="advVar0">SUSC</b><b id="advVar1">RES</b>'+Object.entries(pairLabels).map(([k,[name,unit]])=>'<div class="param-name">'+name+'<small>'+unit+'</small></div>'+[0,1].map(i=>'<input id="p_'+k+'_'+i+'" aria-label="'+name+' '+(i?'RES':'SUSC')+'" type="number" min="0" max="10000" step="any" required>').join('')).join('');
$('#sharedParams').innerHTML=Object.entries(sharedLabels).map(([k,l])=>'<label>'+l+'<input id="p_'+k+'" type="number" min="0" max="10000" step="any" required></label>').join('');
function fillAdvanced(s,d,a,p){$('#advSpacing').value=s;$('#advDuration').value=d;$('#advScale').value=a??'';for(const k of Object.keys(pairLabels))for(const i of [0,1])$('#p_'+k+'_'+i).value=p[k][i];for(const k of Object.keys(sharedLabels))$('#p_'+k).value=p[k];$('#advError').hidden=true}
$('#advanced').onclick=()=>{$('#advVar0').textContent=varietyNames[0];$('#advVar1').textContent=varietyNames[1];for(const k of Object.keys(pairLabels))for(const i of [0,1])$('#p_'+k+'_'+i).setAttribute('aria-label',pairLabels[k][0]+' '+varietyNames[i]);fillAdvanced(spacing,duration,customScale,params);$('#advancedDialog').showModal()};
$('#advReset').onclick=()=>fillAdvanced(1,300,null,defaults);
$('#advancedForm').onsubmit=e=>{e.preventDefault();const s=Number($('#advSpacing').value),d=Number($('#advDuration').value),a=$('#advScale').value===''?null:Number($('#advScale').value),ratio=(a??scales[Number($('#scale').value)])/s;
 if(ratio<.01-1e-14||ratio>20+1e-14){$('#advError').textContent='Dispersal scale / spacing must be between 0.01 and 20.';$('#advError').hidden=false;return}
 const p={};for(const k of Object.keys(defaults))p[k]=Array.isArray(defaults[k])?[0,1].map(i=>Number($('#p_'+k+'_'+i).value)):Number($('#p_'+k).value);
 spacing=s;duration=d;customScale=a;params=p;$('#advancedDialog').close();syncInputs();
};
// Results export
function csv(rows){return rows.map(r=>r.map(v=>v==null?'':('"'+String(v).replaceAll('"','""')+'"')).join(',')).join('\n')}
function download(name,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
const cols=['layout_id','layout_name','rows','columns','spacing_m','duration_days','a_m','vectors_per_plant','initial_infectious','runs_per_layout','master_seed','paired_initial_sites','mean_step_distance_m','variety_1_count','variety_2_count','variety_1','variety_2','parameters_json'];
function settingsCols(k){const o=result.opts;return [k,layoutName(k),rowsFor(o),colsFor(o),o.spacing,o.duration,o.a,o.m,o.i0,o.runs,o.seed,o.paired,result.kernel.meanStep,agg[k].ns,agg[k].nr,...vNames(o),JSON.stringify(o.params)]}
function exportResults(kind){
 if(!result)return;const o=result.opts,M=plantTotal(o),positions=positionsFor(o),colsN=colsFor(o),vn=vNames(o),suffix=rowsFor(o)+'x'+colsN+'_a'+o.a+'_m'+o.m+'_i'+o.i0+'_seed'+o.seed;
 if(kind==='json'){
 const output={...result,field:{rows:rowsFor(o),columns:colsN,active_cells:positions,coordinates_m:positions.map(p=>[p%colsN*o.spacing,Math.floor(p/colsN)*o.spacing]),spacing_m:o.spacing,days:o.duration,observation_days:Array.from({length:61},(_,i)=>actualDay(i)),maps:result.maps},parameters:{...o.params,periodic_vector_abundance:false},units:{incidence:'infectious plant count',susc:'infectious '+vn[0]+' count',res:'infectious '+vn[1]+' count',vectors:'viruliferous vector count',transitionTimes:'days, -1 if absent',yieldTHa:'tonnes per hectare',snapshots:'base64; 61 time-major blocks of ceil(number_of_plants/4) bytes; each byte holds four 2-bit states (least significant first); 0=S, 1=L, 2=I'},source:'Cropmix 0.2.0 spatial SPT simulation'};
 return download('cropmix_'+suffix+'.json',JSON.stringify(output),'application/json')
 }
 let rows=[];
 if(kind==='summary'){
  rows.push([...cols,'mean_final_incidence_fraction','mcse_fraction','mean_final_variety_1_fraction','mean_final_variety_2_fraction','mean_yield_t_ha','yield_mcse_t_ha','potential_yield_t_ha','yield_loss_fraction']);
  for(const [k,r] of Object.entries(agg)){rows.push([...settingsCols(k),r.final/100,r.mcse==null?null:r.mcse/100,r.susc==null?null:r.susc/100,r.res==null?null:r.res/100,r.yield,r.yieldMCSE,r.potential,r.loss==null?null:r.loss/100])}
 }else if(kind==='trajectories'){
  // Keep the large exports lean: parameters in full JSON or summary.
  const header=cols.slice(0,-1);
  rows.push([...header,'replicate','event_seed','site_stream_seed','day','infectious_plants','infectious_variety_1','infectious_variety_2','viruliferous_vectors','incidence_fraction','variety_1_fraction','variety_2_fraction','vector_prevalence','yield_at_day_t_ha']);
  for(const [k,val] of Object.entries(result.results)){const base=settingsCols(k).slice(0,-1),{ns,nr}=agg[k];val.reps.forEach((r,j)=>r.incidence.forEach((inc,t)=>rows.push([...base,j+1,r.eventSeed,val.siteSeed,actualDay(t),inc,r.susc[t],r.res[t],r.vectors[t],inc/M,ns?r.susc[t]/ns:null,nr?r.res[t]/nr:null,r.vectors[t]/(M*o.m),yieldAt(r,t,o,ns,nr)])))}
 }else if(kind==='maps'){
  rows.push(['layout_id','layout_name','rows','columns','spacing_m','master_seed','replicate','event_seed','site_stream_seed','observation_day','row','column','variety','initial_infectious','state_at_observation','latent_at_day','infectious_at_day','final_state']);
  // Build bounded chunks instead of retaining one enormous array of objects.
  const chunks=[csv(rows)+'\n'];
  for(const [k,val] of Object.entries(result.results))val.reps.forEach((r,j)=>{const init=new Set(r.initial),base=[k,layoutName(k),rowsFor(o),colsN,o.spacing,o.seed,j+1,r.eventSeed,val.siteSeed,actualDay()];const lines=r.final.map((v,p)=>[...base,Math.floor(positions[p]/colsN)+1,positions[p]%colsN+1,vn[result.maps[k][p]],Number(init.has(p)),['S','L','I'][stateAt(r,p,day)],r.latentAt?.[p]>=0?r.latentAt[p]:null,r.infectiousAt?.[p]>=0?r.infectiousAt[p]:null,['S','L','I'][v]]);chunks.push(csv(lines)+'\n')});
  return download('cropmix_maps_day'+fmtDay(actualDay())+'_'+suffix+'.csv',chunks.join(''),'text/csv;charset=utf-8');
 }else if(kind==='designs'){
  rows.push(['layout_id','layout_name','rows','columns','spacing_m','row','column','variety']);
  for(const [k,map] of Object.entries(result.maps))map.forEach((v,p)=>rows.push([k,layoutName(k),rowsFor(o),colsN,o.spacing,Math.floor(positions[p]/colsN)+1,positions[p]%colsN+1,vn[v]]));
 }
 download('cropmix_'+kind+'_'+suffix+'.csv',csv(rows),'text/csv;charset=utf-8');
}
$('#settings').addEventListener('submit',run);
$('#reset').onclick=reset;
$('#fieldSize').onchange=e=>{if(e.target.value==='custom')return;N=Number(e.target.value);fieldSpec=null;customPatterns=null;geometryBusy=false;geoRequest++;geometryChanged();setupChoices()};
for(const id of ['m','i0']){$('#'+id).innerHTML=[1,5,10].map(v=>'<button type="button" data-value="'+v+'" aria-pressed="false">'+v+'</button>').join('');$$('#'+id+' button').forEach(b=>b.onclick=()=>{$('#'+id+'Value').value=b.dataset.value;syncInputs()})}
$('#shuffle').onclick=()=>{$('#seed').value=crypto.getRandomValues(new Uint32Array(1))[0]%2147483648;syncInputs()};
for(const id of ['scale','seed','runs','paired','mValue','i0Value'])$('#'+id).addEventListener('input',syncInputs);
$('#cancel').onclick=()=>{worker?.terminate();busy=false;$('#progress').hidden=true;$('#cancel').hidden=true;setError('');startWorker()};
$('#day').oninput=e=>{stopPlaying();updateDay(Number(e.target.value))};
$('#play').onclick=()=>{if(!result)return;if(playing!==null){stopPlaying();return}if(day>=60)updateDay(0);$('#play').textContent='Ⅱ';$('#play').setAttribute('aria-label','Pause timeline');playing=setInterval(()=>{updateDay(day+1);if(day>=60)stopPlaying()},180)};
$$('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;$$('[data-mode]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));renderMaps()});
$$('[data-series]').forEach(b=>b.onclick=()=>{series=b.dataset.series;$$('[data-series]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));renderChart()});
$('#chart').addEventListener('pointerdown',e=>{if(!result)return;const p=$('#chart').createSVGPoint();p.x=e.clientX;p.y=e.clientY;const s=p.matrixTransform($('#chart').getScreenCTM().inverse());stopPlaying();updateDay((s.x-50)/(760-50-16)*60)});
$('#maps').onpointermove=e=>{const el=e.target.closest('[data-map]'),tip=$('#tooltip');if(!el){tip.hidden=true;return}const o=result.opts,cell=cellAt(e,el,rowsFor(o),colsFor(o)),ix=positionsFor(o).indexOf(cell);if(ix<0){tip.hidden=true;return}const d=mapData(el.dataset.map,ix);tip.textContent='Row '+(Math.floor(cell/colsFor(o))+1)+', column '+(cell%colsFor(o)+1)+' · '+vNames(o)[d.v]+'\nInfectious '+pct(d.i*100)+' · Latent '+pct(d.l*100)+' · Uninfected '+pct(d.s*100);tip.hidden=false;tip.style.left=Math.max(2,Math.min(innerWidth-tip.offsetWidth-5,e.clientX+12))+'px';tip.style.top=Math.max(2,Math.min(innerHeight-tip.offsetHeight-5,e.clientY+12))+'px'};
$('#maps').onpointerleave=()=>$('#tooltip').hidden=true;
$('#methodsOpen').onclick=()=>$('#methods').showModal();$('#export').onclick=()=>$('#downloads').showModal();
$$('.close').forEach(b=>{b.type='button';b.onclick=()=>b.closest('dialog').close()});
$$('[data-export]').forEach(b=>b.onclick=()=>{exportResults(b.dataset.export);$('#downloads').close()});
(async()=>{
 try{
  const read=async p=>{const r=await fetch(p);if(!r.ok)throw Error('Cannot load '+p);return r.json()};
  let initial;[geometry,initial]=await Promise.all([read('geometry.release-422dcfb5d496de2a.json'),read('initial.release-c7fb8efae5f56fbe.json')]);
  for(const [n,maps] of Object.entries(geometry.maps))for(const k of keys)if(maps[k].length!==n*n||countR(maps[k])!==n*n/2)throw Error('Invalid 50:50 canonical planting design: '+k);
  setupChoices();apply(initial);startWorker();
 }catch(e){setError(e.message);setStatus('Setup failed.')}
})();
