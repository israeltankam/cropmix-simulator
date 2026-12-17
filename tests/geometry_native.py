"""Use the native Cropmix dense kernel and the original publication event loop.
Only geometric destination selection and the dimension are adapted."""
import inspect,json,pathlib
import numpy as np
from cropmix import publication_backend as pb, simulation as sim
import general as gen
original=pb._single_publication_ssa.py_func
batch=pb.batch_publication_ssa.py_func
source=inspect.getsource(original).split('\n',1)[1].replace('n_sites = N * N','n_sites = cultivar.shape[0]')
namespace=dict(pb.__dict__)
exec(source,namespace)
single=namespace['_single_publication_ssa']
def batch_wrapper(*args):
    B=dict(pb.__dict__); B['_single_publication_ssa']=single
    src=inspect.getsource(batch).split('\n',1)[1].replace('n_sites = N * N','n_sites = cultivar.shape[0]').replace('prange(','range(')
    exec(src,B);return B['batch_publication_ssa'](*args)
cases=[]
for label,rows,cols,mask,init,rho,names in [
    ('rectangle',6,10,[1]*60,4,[0.,0.],['SUSC','RES']),
    ('L-shaped mask',7,9,[int(r<3 or c<4) for r in range(7) for c in range(9)],4,[.1,.2],['Var A','Var B']),
    ('odd disease free',3,5,[1]*15,0,[0.,0.],['Alice','Bob']),
    ('two plants',2,2,[1,0,0,1],1,[0.,0.],['A','B'])]:
    spec=dict(rows=rows,cols=cols,mask=mask)
    p=json.loads(json.dumps(gen.DEFAULT_PARAMS));p['rho']=rho
    opts=dict(N=10,field=spec,spacing=1.,duration=12.,params=p,a=.6,m=2,i0=init,seed=1725,runs=2,paired=True,layouts=['checkerboard','random'],varietyNames=names)
    if label=='L-shaped mask':
        opts['layouts']+=['custom_painted','custom_monoculture']
        opts['customs']={'custom_painted':{'name':'Hand-painted','map':[int(i%5 in (0,1)) for i in range(sum(mask))]},'custom_monoculture':{'name':'Monoculture','map':[0]*sum(mask)}}
    opts,maps=gen.normalize(opts); field,_=gen.field_geometry(spec)
    kernel=gen.system_for(opts).kernel.prepare(field)
    def sample(source,N,drs,dcs,cdf,balance,max_balance):
        return sim._sample_cdf_row.py_func(kernel.cdf,source,np.random.random())
    namespace['_sample_balanced_destination']=sample;pb.batch_publication_ssa=batch_wrapper
    expected={k:gen.experiment(k,opts,v,kernel) for k,v in maps.items()}
    cases.append(dict(label=label,opts=opts,expected=expected,maps={k:v.tolist() for k,v in maps.items()},meanStep=kernel.mean_step_distance))
    print(label,field.n_sites,flush=True)
pathlib.Path('tests/geometry-native.json').write_text(json.dumps(cases,separators=(',',':'),allow_nan=False))
