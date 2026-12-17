import os,json,pathlib
import numpy as np
from cropmix import publication_backend as pb
import general as gen
cases=[]
def check_case(label,settings):
    opts,maps=gen.normalize(settings)
    ratio=opts['a']/opts['spacing']
    kernel=pb.prepare_structured_kernel(opts['N'],ratio,max_iter=50000)
    out={}
    for k,v in maps.items():
        out[k]=gen.experiment(k,opts,v,kernel)
        print(label,k,out[k]['reps'][0]['events'],flush=True)
    cases.append({'label':label,'opts':opts,'expected':out,'meanStep':kernel.mean_step_distance*opts['spacing']})
def opts(n,a,m,i0,days,keys,runs=1,**kw):
    d=dict(N=n,a=a,m=m,i0=i0,seed=1725,runs=runs,paired=True,layouts=keys,duration=days,spacing=1.)
    d.update(kw);return d
check_case('20x20',opts(20,.2,5,9,90,['checkerboard','quadrant'],2))
check_case('30x30',opts(30,.05,1,5,55,['2x2_block_checkerboard','random']))
check_case('50x50',opts(50,.5,1,5,40,['vertical_stripes','half_split']))
check_case('100x100',opts(100,.2,1,15,20,['random']))
p=json.loads(json.dumps(gen.DEFAULT_PARAMS));p.update(rho=[.13,.09],gamma=[.2,.15],sigma=.8,clearance=3.,yield_healthy=[40.,27.],yield_infected=[6.,1.])
n=20; map=[int(i%3==0) for i in range(n*n)]
check_case('custom + roguing',opts(n,.3,2,20,45,['custom_one','mono'],2,params=p,customs={'custom_one':{'name':'Custom field','map':map},'mono':{'name':'Pure SUSC','map':[0]*(n*n)}}))
check_case('custom scale and spacing',opts(10,.47,1,5,45,['random'],spacing=.8))
check_case('disease-free',opts(20,.2,5,0,30,['checkerboard']))
pathlib.Path('tests/general-native.json').write_text(json.dumps(cases,separators=(',',':'),allow_nan=False))
