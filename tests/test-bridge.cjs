const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {loadPyodide}=require('../dist/python/pyodide.js');
const makeSSA=require('../dist/engine.js');
(async()=>{
 const wasm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync('dist/ssa.wasm')),{env:{log:Math.log}});
 const {denseData,...legacyExports}=wasm.exports;
 // The old engine had no dense CDF export. Reject it before the worker becomes ready.
 assert.throws(()=>makeSSA({exports:legacyExports}),/Incompatible Cropmix simulation engine/);
 const evaluateSSA=makeSSA(wasm);
 assert.equal(evaluateSSA.abi,'cropmix-browser-4');
 assert.equal(typeof evaluateSSA.setDense,'function');
 const py=await loadPyodide({indexURL:path.resolve('dist/python')+'/',packages:['numpy']});
 // Reproduced the exact previous line-72 traceback with an undefined callback.
 // Now reject a missing callback at import, before kernel preparation.
 py.registerJsModule('cropmix_bridge',{abi:evaluateSSA.abi,evaluateSSA,setDenseCDF:null,reportProgress:()=>{}});
 assert.throws(()=>py.runPython(fs.readFileSync('dist/browser.py','utf8')),/Incompatible Cropmix simulation engine/);
 console.log('Missing geometry callback and obsolete WASM detected at startup.');
})().catch(err=>{console.error(err);process.exitCode=1});
