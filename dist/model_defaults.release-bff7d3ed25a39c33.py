"""Default model parameters, canonical maps and deterministic seed derivation."""
import hashlib
import numpy as np
import cropmix as cm
from cropmix import publication_backend as pb
assert cm.__version__=='0.2.0'
N,M,MASTER=10,100,20260824
SCALES=(0.01,0.05,0.1,0.2,0.3,0.5,1.,2.625)
OBS=np.linspace(0.,300.,61)
FIELD=cm.Field.rectangular(N,N,spacing=1.0)
varieties=(
    cm.Variety('SUSC',cm.HostTransmission(15.31,1.34),cm.PlantParameters(1/30,0),cm.YieldParameters(31,3.1)),
    cm.Variety('RES',cm.HostTransmission(4.84,0.42),cm.PlantParameters(1/30,0),cm.YieldParameters(25,2.1)))
SYSTEM=cm.CropMixSystem(varieties,cm.VectorParameters(0.19,0.45),cm.PathogenParameters(19.37),cm.ExponentialKernel(0.2))
R,C=np.indices((N,N))
random_grid=np.repeat([0,1],50).astype(np.int8)
np.random.default_rng(MASTER+1).shuffle(random_grid)
grids={'random':random_grid.reshape(N,N),'checkerboard':(R+C)%2,'vertical_stripes':C%2,'2x2_block_checkerboard':((R+1)//2+(C+1)//2)%2,'quadrant':(R<5)^(C<5),'half_split':C>=5}
designs={k:cm.MixtureDesign(FIELD,tuple(np.where(g.ravel()==0,'SUSC','RES').tolist())) for k,g in grids.items()}
for d in designs.values():
    SYSTEM.validate_design(d)
    assert d.counts=={'SUSC':50,'RES':50}
assert len({d.assignment for d in designs.values()})==6
codes={k:np.array([int(v=='RES') for v in d.assignment],dtype=np.int8) for k,d in designs.items()}
def biological_inputs(system):
    system.ensure_spatial_supported()
    def pair(section,attr):return np.array([getattr(getattr(v,section),attr) for v in system.varieties],dtype=np.float64)
    return (pair('transmission','acquisition_rate'),pair('transmission','inoculation_rate'),pair('plant','latent_progression_rate'),pair('plant','roguing_rate'),system.vector.dispersal_rate,system.vector.mortality_rate,system.pathogen.vector_clearance_rate,pair('yield_model','healthy'),pair('yield_model','infected'))
def seed_for(master,scale,m,initial,name):
    payload=f'{master}|ensemble|{float(scale):.12g}|{m}|{initial}|{name}'.encode()
    return int.from_bytes(hashlib.sha256(payload).digest()[:8],'little')%2147483647
def inputs(key,opts,kernel):
    a,m,i0,n,master=(opts[t] for t in ('a','m','i0','runs','seed'))
    assert key in codes and m in (1,5,10) and i0 in (1,5,10) and a in SCALES
    assert 0<=master<=2147483647 and 1<=n<=200 and kernel.scale==a
    system=SYSTEM.with_kernel_scale(a)
    system.validate_design(designs[key])
    stream=seed_for(master,a,m,i0,key)
    site_stream=seed_for(master,a,m,i0,'shared') if opts.get('paired') else stream
    return (N,codes[key],kernel.balance,kernel.displacement_dr,kernel.displacement_dc,kernel.displacement_cdf,m,pb.random_initial_sites(n,M,i0,site_stream),OBS,300.,pb.event_seeds(stream,n),*biological_inputs(system))
def native_result(key,opts,kernel):
    args=inputs(key,opts,kernel)
    yy,ff,inc,vec,inc_s,inc_r,states,counts=pb.batch_publication_ssa(*args)
    return [dict(initial=starts.tolist(),eventSeed=int(ev),events=int(count),final=state.tolist(),incidence=np.rint(it*100).astype(int).tolist(),susc=np.rint(st*50).astype(int).tolist(),res=np.rint(rt*50).astype(int).tolist(),vectors=np.rint(vt*100*opts['m']).astype(int).tolist(),yieldTHa=float(y)) for starts,ev,count,state,it,st,rt,vt,y in zip(args[7],args[10],counts,states,inc,inc_s,inc_r,vec,yy)]
