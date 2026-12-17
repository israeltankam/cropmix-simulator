const CROPMIX_BRIDGE_ABI="cropmix-browser-4";
function makeSSA(instance){
 const {data,outdata,snapshotdata,denseData,simulate,memory}=instance.exports;
 if(![data,outdata,snapshotdata,denseData,simulate].every(f=>typeof f==='function')||!(memory instanceof WebAssembly.Memory))
  throw Error('Incompatible Cropmix simulation engine. Reload the page to load the current release.');
 const maxSites=10000, maxOffsets=39600, obs=61;
 const inbuf=new Float64Array(memory.buffer,data(),5+3*maxSites+3*maxOffsets+15+obs);
 const outbuf=new Float64Array(memory.buffer,outdata(),3+4*obs+3*maxSites);
 function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
 let denseSites=0;
 const run=packed=>{
  const f=JSON.parse(packed),N=f[0],M=N<0?-N:N*N,D=N<0?0:(2*N-1)**2-1,i0=f[2];
  if(!Number.isInteger(N)||(N>=0?(N<2||N>100):(-N<2||-N>1600||-N!==denseSites))||!Number.isInteger(i0)||i0<0||i0>M||f.length!==5+2*M+3*D+i0+15+obs)throw Error('Unexpected input shape');
  inbuf.set(f);simulate();
  const arr=(start,n=obs)=>Array.from(outbuf.subarray(start,start+n));
  const offset=3+4*obs, rhoOffset=5+2*M+3*D+i0+6;
  const snapshot=f[rhoOffset]!==0||f[rhoOffset+1]!==0;
  const bytes=snapshot?new Uint8Array(memory.buffer,snapshotdata(),Math.ceil(M/4)*obs):null;
  return JSON.stringify([outbuf[1],outbuf[2],arr(3),arr(3+obs),arr(3+2*obs),arr(3+3*obs),arr(offset,M),outbuf[0],snapshot?null:arr(offset+M,M),snapshot?null:arr(offset+2*M,M),snapshot?b64(bytes):null]);
 };
 run.setDense=(proxy,n)=>{
  if(!Number.isInteger(n)||n<2||n>1600)throw Error('Unsupported custom geometry size');
  const buf=proxy.getBuffer('f64');
  try{if(buf.data.length!==n*n)throw Error('Invalid Cropmix CDF');new Float64Array(memory.buffer,denseData(),n*n).set(buf.data);denseSites=n}
  finally{buf.release()}
 };
 run.abi=CROPMIX_BRIDGE_ABI;
 return run;
}
if(typeof module!=='undefined')module.exports=makeSSA;
