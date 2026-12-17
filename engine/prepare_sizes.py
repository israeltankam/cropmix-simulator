"""Generate exact canonical maps and native balanced kernels for larger presets."""
from model_defaults import *
import json, pathlib
def save(p,x):pathlib.Path(p).write_text(json.dumps(x,separators=(',',':'),allow_nan=False))
def arr(x):return x.tolist() if isinstance(x,np.ndarray) else x
out=pathlib.Path('dist/kernels');out.mkdir(exist_ok=True)
config=json.loads(pathlib.Path('dist/model_config.json').read_text())
nested={};means={}
for n in [10,20,30,50,100]:
    field=cm.Field.rectangular(n,n,spacing=1.0); r,c=np.indices((n,n));m=n*n
    g=np.repeat([0,1],m//2).astype(np.int8);np.random.default_rng(MASTER+1).shuffle(g)
    shift=int(n%4!=0)
    grids={'random':g.reshape(n,n),'checkerboard':(r+c)%2,'vertical_stripes':c%2,'2x2_block_checkerboard':((r+shift)//2+(c+shift)//2)%2,'quadrant':(r<n//2)^(c<n//2),'half_split':c>=n//2}
    for key,v in grids.items():
        d=cm.MixtureDesign(field,tuple(np.where(v.ravel()==0,'SUSC','RES').tolist()))
        assert d.counts=={'SUSC':m//2,'RES':m//2}
    nested[str(n)]={k:np.asarray(v,dtype=int).ravel().tolist() for k,v in grids.items()}
    means[str(n)]={}
    for a in SCALES:
        if n==10:kdict=config['kernels'][f'{a:g}']
        else:
            k=pb.prepare_structured_kernel(n,a,max_iter=50000)
            kdict={k1:arr(v) for k1,v in vars(k).items()}
            save(out/f'{n}-{a:g}.json',kdict)
        means[str(n)][f'{a:g}']={'meanStep':kdict['mean_step_distance'],'maxRowError':kdict['max_row_error']}
        print(n,a,kdict['iterations'],kdict['max_row_error'],flush=True)
assert nested['10']==config['maps']
save('dist/geometry.json',{'maps':nested,'diagnostics':means})
