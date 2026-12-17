importScripts('./engine.release-bfac9ede328dfab5.js','./python/pyodide.js');
let finished=0,total=0;
self.reportProgress=()=>postMessage({type:'progress',done:++finished,total});
async function resource(path){
 const res=await fetch('./'+path);if(!res.ok)throw Error(path+' ('+res.status+')');
 return new Uint8Array(await res.arrayBuffer());
}
async function start(){
 const wheel='cropmix-0.2.0-py3-none-any.whl';
 const [py,mod,whl,model,general,config,driver]=await Promise.all([
  loadPyodide({indexURL:new URL('./python/',self.location).href,packages:['numpy']}),
  resource('ssa.release-66ac611fdf561087.wasm').then(bytes=>WebAssembly.instantiate(bytes,{env:{log:Math.log}})),
  resource('python/'+wheel),resource('model_defaults.release-bff7d3ed25a39c33.py'),resource('general.release-daf19e7c0b7de182.py'),resource('model_config.release-0a62119ef8c960d2.json'),resource('browser.release-a3064f86032a31d9.py')]);
 const evaluateSSA=makeSSA(mod.instance);
 if(evaluateSSA.abi!=='cropmix-browser-4'||typeof evaluateSSA.setDense!=='function')throw Error('Incompatible Cropmix simulation engine. Reload the page to load the current release.');
 const bridge={abi:evaluateSSA.abi,evaluateSSA,setDenseCDF:evaluateSSA.setDense,reportProgress:self.reportProgress};
 py.registerJsModule('cropmix_bridge',bridge);
 py.FS.writeFile(wheel,whl);py.FS.writeFile('model_defaults.py',model);py.FS.writeFile('general.py',general);py.FS.writeFile('model_config.json',config);
 py.runPython(new TextDecoder().decode(driver));
 const compare=py.globals.get('compare'),geometryMaps=py.globals.get('geometry_maps');postMessage({type:'ready',version:py.runPython('cropmix.__version__'),abi:py.runPython('BRIDGE_ABI')});return {compare,geometryMaps};
}
const init=start().catch(err=>{postMessage({type:'loadError',error:String(err)});return null});
const nativeScales=[.01,.05,.1,.2,.3,.5,1,2.625];
const loadedKernels=new Map();
onmessage=async({data})=>{
 try{
  const engine=await init;if(!engine)return;
  const {compare,geometryMaps}=engine;
  if(data.type==='geometry'){postMessage({type:'geometry',requestId:data.requestId,maps:JSON.parse(geometryMaps(JSON.stringify(data.field)))});return;}
  finished=0;total=data.runs*data.layouts.length;
  const ratio=data.a/data.spacing,key=nativeScales.find(a=>Math.abs(a-ratio)<1e-13);
  let prepared='';
  if(!data.field && data.N!==10&&key!==undefined){
   const path='kernels/'+data.N+'-'+key+'.json';
   postMessage({type:'stage',message:'Loading balanced movement kernel…'});
   if(!loadedKernels.has(path)){
    const r=await fetch(path);if(!r.ok)throw Error('Could not load movement kernel.');
    if(loadedKernels.size>=4)loadedKernels.delete(loadedKernels.keys().next().value);
    loadedKernels.set(path,await r.text());
   }
   prepared=loadedKernels.get(path);
  }else if(data.field)postMessage({type:'stage',message:'Preparing movement kernel for the field geometry…'});
  else if(key===undefined)postMessage({type:'stage',message:'Balancing the movement kernel locally. This may take time…'});
  const result=JSON.parse(compare(JSON.stringify(data),prepared));
  postMessage({type:'result',result});
 }catch(err){postMessage({type:'error',error:String(err)})}
};
