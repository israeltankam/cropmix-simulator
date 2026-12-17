const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {loadPyodide}=require('../dist/python/pyodide.js');
const native=require('./native.json');
const evaluateSSA=require('../dist/engine.js')(new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync('dist/ssa.wasm')),{env:{log:Math.log}}));
let total=0;
(async()=>{
 const py=await loadPyodide({indexURL:path.resolve('dist/python')+'/',packages:['numpy']});
 assert.equal(evaluateSSA.abi,'cropmix-browser-4');
 py.registerJsModule('cropmix_bridge',{abi:evaluateSSA.abi,evaluateSSA,setDenseCDF:evaluateSSA.setDense,reportProgress:()=>total++});
 const w='cropmix-0.2.0-py3-none-any.whl';
 py.FS.writeFile(w,fs.readFileSync('dist/python/'+w));
 for(let file of ['model_defaults.py','model_config.json','general.py'])py.FS.writeFile(file,fs.readFileSync('dist/'+file));
 py.runPython(fs.readFileSync('dist/browser.py','utf8'));const compare=py.globals.get('compare');
 console.log('Cropmix imported',py.runPython('cropmix.__version__'));
 for(const item of native){
  const opts={...item.opts,layouts:Object.keys(item.results)};
  const sim=JSON.parse(compare(JSON.stringify(opts)));assert.equal(sim.version,'0.2.0');
  for(const k of opts.layouts){
   const actual=sim.results[k].reps.map(({infectiousAt,latentAt,...r})=>r);
   assert.deepEqual(actual,item.results[k]);
   for(const r of sim.results[k].reps){
    r.incidence.forEach((v,t)=>assert.equal(v,r.infectiousAt.filter(x=>x>=0&&x<=5*t).length));
    assert.deepEqual(r.final,r.infectiousAt.map((v,i)=>v>=0?2:r.latentAt[i]>=0?1:0));
    assert.equal(new Set(r.initial).size,opts.i0);
   }
  }
  if(opts.a===0.2){
   const initial={...opts,layouts:['checkerboard','random','half_split'],runs:5};
   const r=compare(JSON.stringify(initial));assert.equal(r,compare(JSON.stringify(initial)));
   fs.writeFileSync('dist/initial.json',r);
  }
  console.log('Matched at',opts.a);
 }
 for(const item of require('./general-native.json')){
  const opts=item.opts, ratio=opts.a/opts.spacing, file='dist/kernels/'+opts.N+'-'+ratio+'.json';
  const sim=JSON.parse(compare(JSON.stringify(opts),fs.existsSync(file)?fs.readFileSync(file,'utf8'):''));
  assert.ok(Math.abs(sim.kernel.meanStep-item.meanStep)<1e-8);
  const M=opts.N**2,days=Array.from({length:61},(_,t)=>t*opts.duration/60);
  for(const k of opts.layouts){
    const map=sim.maps[k],ns=map.filter(v=>v===0).length,nr=M-ns;
    assert.equal(map.length,M);
    const actual=sim.results[k].reps.map(({infectiousAt,latentAt,snapshots,...r})=>r);
    const ex=item.expected[k].reps;
    for(let i=0;i<actual.length;i++){
     assert.equal(actual[i].events,ex[i].events,item.label+' event count');
     assert.deepEqual(actual[i],ex[i]);
    }
    for(const r of sim.results[k].reps){
     const packed=r.snapshots?Buffer.from(r.snapshots,'base64'):null;
     const state=(j,t)=>packed?(packed[t*Math.ceil(M/4)+(j>>2)]>>(2*(j%4)))&3:
            r.infectiousAt[j]>=0&&r.infectiousAt[j]<=days[t]?2:r.latentAt[j]>=0&&r.latentAt[j]<=days[t]?1:0;
     for(let t=0;t<61;t++){
      const states=map.map((v,j)=>state(j,t));assert.ok(states.every(s=>s>=0&&s<=2));
      assert.equal(states.filter(s=>s===2).length,r.incidence[t]);assert.equal(states.filter((s,j)=>s===2&&map[j]===0).length,r.susc[t]);assert.equal(states.filter((s,j)=>s===2&&map[j]===1).length,r.res[t]);
      if(t===60)assert.deepEqual(states,r.final);
     }
     assert.equal(new Set(r.initial).size,opts.i0);
     const pp=opts.params, yieldCheck=((ns-r.susc[60])*pp.yield_healthy[0]+r.susc[60]*pp.yield_infected[0]+(nr-r.res[60])*pp.yield_healthy[1]+r.res[60]*pp.yield_infected[1])/M;
     assert.ok(Math.abs(yieldCheck-r.yieldTHa)<1e-9);
    }
  }
  console.log('General scenario matched:',item.label);
 }
 for(const item of require('./geometry-native.json')){
  const opts=item.opts,M=opts.field.mask.reduce((a,b)=>a+b,0);
  const sim=JSON.parse(compare(JSON.stringify(opts)));assert.equal(sim.version,'0.2.0');
  assert.deepEqual(sim.maps,item.maps);
  assert.ok(Math.abs(sim.kernel.meanStep-item.meanStep)<1e-10);
  assert.ok(sim.kernel.maxRowError<1e-8);
  assert.deepEqual(sim.opts.varietyNames,opts.varietyNames);
  assert.equal(compare(JSON.stringify(opts)),compare(JSON.stringify(opts)));
  for(const k of opts.layouts){
   const map=sim.maps[k],ns=map.filter(v=>!v).length,nr=M-ns;
   if(opts.customs?.[k])assert.deepEqual(map,opts.customs[k].map);else assert.equal(nr,Math.floor(M/2));
   const actual=sim.results[k].reps.map(({infectiousAt,latentAt,snapshots,...r})=>r);
   assert.deepEqual(actual,item.expected[k].reps,item.label+' native event loop comparison');
   for(const r of sim.results[k].reps){
    const packed=r.snapshots?Buffer.from(r.snapshots,'base64'):null;
    const state=(j,t)=>packed?(packed[t*Math.ceil(M/4)+(j>>2)]>>(2*(j%4)))&3:
                r.infectiousAt[j]>=0&&r.infectiousAt[j]<=t*opts.duration/60?2:r.latentAt[j]>=0&&r.latentAt[j]<=t*opts.duration/60?1:0;
    for(let t=0;t<61;t++){const states=map.map((v,j)=>state(j,t));assert.equal(states.filter(s=>s===2).length,r.incidence[t]);if(t===60)assert.deepEqual(states,r.final)}
    const p=opts.params;assert.ok(Math.abs(((ns-r.susc[60])*p.yield_healthy[0]+r.susc[60]*p.yield_infected[0]+(nr-r.res[60])*p.yield_healthy[1]+r.res[60]*p.yield_infected[1])/M-r.yieldTHa)<1e-9);
   }
  }
  console.log('Geometry matched:',item.label,M,'plants');
 }
 const check=JSON.parse(compare(JSON.stringify({...native[0].opts,layouts:Object.keys(native[0].results)})));
 for(const k of Object.keys(native[0].results))assert.deepEqual(check.results[k].reps.map(({infectiousAt,latentAt,...r})=>r),native[0].results[k]);
 console.log('Square check after custom geometry passed.');
 console.log(total,'full browser runs, all checks passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});
