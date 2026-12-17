"""Install pinned Cropmix wheel for the grid workflow in the worker.
Native SciPy prepared kernels; ahead-of-time WASM replaces Numba JIT.
The original batch_publication_ssa orchestrates the single-run calls.
"""
import json,hashlib,sys,re,zipfile
from cropmix_bridge import evaluateSSA,reportProgress,setDenseCDF,abi
BRIDGE_ABI='cropmix-browser-4'
if abi!=BRIDGE_ABI or not all(callable(f) for f in (evaluateSSA,reportProgress,setDenseCDF)):
    raise RuntimeError('Incompatible Cropmix simulation engine. Reload the page to load the current release.')
from pathlib import Path
import numpy as np
wheel=Path('cropmix-0.2.0-py3-none-any.whl')
if hashlib.sha256(wheel.read_bytes()).hexdigest()!='193bcaa757136d7ae8dba6991317b66ed803a83ae0e3ed84ad7008214c81b9ab':raise ImportError('Unexpected Cropmix wheel')
with zipfile.ZipFile(wheel) as z:
    out=Path('cropmix');out.mkdir(exist_ok=True)
    for mod in ['__init__','errors','geometry','design','biology','system','kernels','publication_backend']:
        path=out/(mod+'.py');source=z.read(str(path)).decode()
        if mod=='__init__':
            source=source.split('__all__')[0]
            source=re.sub(r'from \.calibration import \(.*?\)\n','',source,flags=re.S)
            source=re.sub(r'^from \.(meanfield|optimization|results|scenario|simulation) import .*$', '',source,flags=re.M)
        if mod=='design':source=source.replace('import pandas as pd\n','').replace('        return pd.DataFrame(', '        import pandas as pd\n        return pd.DataFrame(')
        if mod=='publication_backend':
            source=source[:source.index('@njit(cache=True)')]+source[source.index('def batch_publication_ssa('):source.index('def run_ensemble(')]
            source=re.sub(r'^from (scipy|numba).*$', '',source,flags=re.M).replace('in prange(', 'in range(').replace('n_sites = N * N','n_sites = cultivar.shape[0]')
        path.write_text(source)
sys.path.insert(0,str(Path.cwd()))
import cropmix
from cropmix import publication_backend as pb
import model_defaults as pre


import general as gen
# Same zero-padded linear convolution and same-mode central crop as SciPy.
# Cache the FFT of the offset weights during each balancing solve.
_fft_cache={}
def numpy_fftconvolve(a,b,mode='same'):
    assert mode=='same'
    size=tuple(int(x+y-1) for x,y in zip(a.shape,b.shape))
    shape=tuple(1<<(x-1).bit_length() for x in size)
    key=(id(b),shape)
    if key not in _fft_cache:
        if len(_fft_cache)>2:_fft_cache.clear()
        _fft_cache[key]=(b,np.fft.rfft2(b,s=shape,axes=(0,1)))
    out=np.fft.irfft2(np.fft.rfft2(a,s=shape,axes=(0,1))*_fft_cache[key][1],s=shape,axes=(0,1))
    start=tuple((x-1)//2 for x in b.shape)
    return out[start[0]:start[0]+a.shape[0],start[1]:start[1]+a.shape[1]]
pb.fftconvolve=numpy_fftconvolve

def single(N,cultivar,balance,drs,dcs,cdf,m,initial,obs,t_end,event_seed,acq,inoc,gamma,rho,sigma,omega,clearance,yh,yi):
    if len(obs)!=61 or len(cdf)!=(0 if N<0 else (2*N-1)**2-1):raise ValueError('Unsupported kernel or observation grid')
    packed=np.concatenate(([N,m,len(initial),event_seed,t_end],cultivar,balance,drs,dcs,cdf,initial,np.r_[acq,inoc,gamma,rho,sigma,omega,clearance,yh,yi],obs))
    y,fi,inc,vec,inc_s,inc_r,state,count,l_times,i_times,snapshot=json.loads(evaluateSSA(json.dumps(packed.tolist())))
    transitions.append((l_times,i_times,snapshot));reportProgress()
    return y,fi,inc,vec,inc_s,inc_r,state,count
pb._single_publication_ssa=single
config=json.loads(Path('model_config.json').read_text())
assert config['maps']=={k:v.tolist() for k,v in pre.codes.items()}
kernels={(10,float(a)):pb.StructuredKernel(**{k:np.asarray(v) if type(v) is list else v for k,v in obj.items()}) for a,obj in config['kernels'].items()}

def geometry_maps(request):
    return json.dumps({k:v.tolist() for k,v in gen.geometry_maps(json.loads(request)).items()})

def compare(request,prepared=''):
    global transitions
    opts,maps=gen.normalize(json.loads(request));rows={};N=opts['N'];ratio=opts['a']/opts['spacing']
    akey=next((x for x in gen.SCALES if abs(ratio-x)<1e-13),ratio)
    key=(N,akey)
    field_spec=opts.get('field')
    if field_spec is not None:
        field,indices=gen.field_geometry(field_spec,opts['spacing'])
        try:kernel=gen.system_for(opts).kernel.prepare(field)
        except (RuntimeError,ValueError) as err:raise ValueError('The movement kernel could not be balanced for this shape. Increase the dispersal scale or adjust the field geometry.') from err
        cdf=np.ascontiguousarray(kernel.cdf.ravel(),dtype=np.float64)
        if not callable(setDenseCDF):raise RuntimeError("The geometry engine is unavailable. Reload the page to load the current release.")
        setDenseCDF(cdf,field.n_sites)
    elif key not in kernels:
        if prepared:
            obj=json.loads(prepared)
            if obj['N']!=N or abs(obj['scale']-ratio)>1e-12:raise ValueError('Kernel does not match the field.')
            k=pb.StructuredKernel(**{k:np.asarray(v) if type(v) is list else v for k,v in obj.items()})
        else:
            _fft_cache.clear()
            k=pb.prepare_structured_kernel(N,ratio,max_iter=50000)
            _fft_cache.clear()
        if len(kernels)>25:
            # Preserve the eight 10x10 reference kernels.
            for old in list(kernels):
                if old[0]!=10:del kernels[old];break
        kernels[key]=k
    if field_spec is None:kernel=kernels[key]
    if not np.isfinite(kernel.max_row_error) or kernel.max_row_error>=1e-8:raise ValueError('Kernel balancing did not converge.')
    for key,cultivar in maps.items():
        transitions=[]
        r=gen.experiment(key,opts,cultivar,kernel)
        for rep,(latent,infectious,snapshot) in zip(r['reps'],transitions):
            if snapshot is None:rep.update(latentAt=latent,infectiousAt=infectious)
            else:rep['snapshots']=snapshot
        rows[key]=r
    diag={'meanStep':kernel.mean_step_distance*(opts['spacing'] if field_spec is None else 1.),'maxRowError':kernel.max_row_error,'ratio':ratio,'iterations':getattr(kernel,'iterations',None),'precomputed':bool(field_spec is None and (prepared or N==10 and akey in gen.SCALES))}
    if field_spec is not None:diag['maxSymmetryError']=kernel.max_symmetry_error
    return json.dumps(dict(opts=opts,results=rows,version=cropmix.__version__,maps={k:v.tolist() for k,v in maps.items()},kernel=diag),separators=(',',':'),allow_nan=False)
