"""General square-field experiments using the Cropmix package and its publication SSA."""
import hashlib, json, math
import numpy as np
import cropmix as cm
from cropmix import publication_backend as pb
from model_defaults import MASTER, SCALES, codes, seed_for, biological_inputs
SIZES=(10,20,30,50,100)
DEFAULT_PARAMS={'acquisition':[15.31,4.84],'inoculation':[1.34,.42],
    'gamma':[1/30,1/30],'rho':[0.,0.],'sigma':.45,'omega':.19,'clearance':19.37,
    'yield_healthy':[31.,25.],'yield_infected':[3.1,2.1]}
def canonical_maps(n):
    r,c=np.indices((n,n));g=np.repeat([0,1],n*n//2).astype(np.int8)
    np.random.default_rng(MASTER+1).shuffle(g)
    shift=int(n%4!=0)
    return {k:np.asarray(v,dtype=np.int8).ravel() for k,v in {'random':g,'checkerboard':(r+c)%2,'vertical_stripes':c%2,'2x2_block_checkerboard':((r+shift)//2+(c+shift)//2)%2,'quadrant':(r<n//2)^(c<n//2),'half_split':c>=n//2}.items()}
MAX_DENSE=1600
def field_geometry(spec, spacing=1.):
    if not isinstance(spec,dict):raise ValueError('Invalid field geometry.')
    rows,cols=spec.get('rows'),spec.get('cols')
    if not all(type(v) is int and 2<=v<=100 for v in (rows,cols)):raise ValueError('Use 2 to 100 rows and columns.')
    mask=spec.get('mask')
    if not isinstance(mask,list) or len(mask)!=rows*cols or any(type(v) is not int or v not in (0,1) for v in mask):raise ValueError('Invalid planting mask.')
    mask=np.array(mask,dtype=bool).reshape(rows,cols)
    if not 2<=int(mask.sum())<=MAX_DENSE:raise ValueError('Custom geometry supports 2 to 1600 planting sites.')
    field=cm.Field.rectangular(rows,cols,spacing=spacing) if mask.all() else cm.Field.from_mask(mask,spacing=spacing)
    return field,np.flatnonzero(mask.ravel())
def geometry_maps(spec):
    field,indices=field_geometry(spec)
    rows,cols=spec['rows'],spec['cols'];r,c=np.divmod(indices,cols);m=len(indices)
    g=np.repeat([0,1],(m-m//2,m//2)).astype(np.int8)
    np.random.default_rng(MASTER+1).shuffle(g)
    patterns={'random':g,'checkerboard':(r+c)%2,'vertical_stripes':c%2,'2x2_block_checkerboard':((r+int(rows%4!=0))//2+(c+int(cols%4!=0))//2)%2,'quadrant':(r<rows//2)^(c<cols//2),'half_split':c>=cols//2}
    for k,v in patterns.items():
        v=np.asarray(v,dtype=np.int8).copy()
        # Even fields have exactly half of each cultivar. For odd fields the difference is one.
        delta=int(v.sum())-m//2
        if delta:
            idx=np.flatnonzero(v==(1 if delta>0 else 0))
            v[idx[np.arange(abs(delta))*len(idx)//abs(delta)]]=0 if delta>0 else 1
        patterns[k]=v
    return patterns

def normalize(opts):
    if not isinstance(opts,dict):raise ValueError('Invalid experiment settings')
    opts={**opts}
    n=opts.setdefault('N',10);spacing=opts.setdefault('spacing',1.);duration=opts.setdefault('duration',300.)
    params=opts.setdefault('params',json.loads(json.dumps(DEFAULT_PARAMS)))
    field=opts.get('field');M=field_geometry(field,spacing)[0].n_sites if field is not None else n*n
    variety_names=opts.get('varietyNames',['SUSC','RES'])
    if not isinstance(variety_names,list) or len(variety_names)!=2 or not all(isinstance(v,str) and 1<=len(v)<=24 and v==v.strip() for v in variety_names) or variety_names[0].casefold()==variety_names[1].casefold():raise ValueError('Enter two distinct variety names (1 to 24 characters).')
    def number(x,low,high):
        return isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x) and low<=x<=high
    def integer(x,low,high):return number(x,low,high) and int(x)==x
    if n not in SIZES or not number(spacing,.1,10) or not number(duration,1,730):raise ValueError('Unsupported field size, spacing or season length.')
    if not number(opts['a'],.001,200) or not .01-1e-14<=opts['a']/spacing<=20+1e-14:raise ValueError('Kernel scale divided by spacing must be between 0.01 and 20.')
    if not integer(opts['seed'],0,2147483647) or not integer(opts['i0'],0,M) or not integer(opts['m'],1,100) or not integer(opts['runs'],1,200):raise ValueError('Invalid seed, inoculum, vector abundance or replicate count.')
    if not isinstance(opts.get('paired',False),bool):raise ValueError('Invalid matching option')
    if set(params)!=set(DEFAULT_PARAMS):raise ValueError('Missing or unknown biological parameters')
    for k,v in params.items():
        vv=v if isinstance(DEFAULT_PARAMS[k],list) else [v]
        if (isinstance(DEFAULT_PARAMS[k],list) and (not isinstance(v,list) or len(v)!=2)) or not all(number(x,0,10000) for x in vv):raise ValueError('Invalid parameter: '+k)
    customs=opts.setdefault('customs',{})
    layouts=opts['layouts']
    if not isinstance(customs,dict) or not isinstance(layouts,list) or not layouts or len(set(layouts))!=len(layouts) or len(layouts)>12:raise ValueError('Select 1–12 distinct layouts.')
    if M*opts['runs']*len(layouts)>600000:raise ValueError('This comparison exceeds the browser memory budget. Reduce replicates or layouts.')
    maps=geometry_maps(field) if field is not None else canonical_maps(n); names={k:k for k in maps}
    for key in layouts:
        if key in maps:continue
        d=customs.get(key)
        if not isinstance(d,dict) or not isinstance(d.get('name'),str) or not isinstance(d.get('map'),list) or len(d['map'])!=M or any(x not in (0,1) for x in d['map']):raise ValueError('Invalid custom design: '+str(key))
        maps[key]=np.asarray(d['map'],dtype=np.int8)
        names[key]=d['name']
    # Preserve exact seed strings and integer dimensions across JS and Python.
    opts.update(N=int(n),m=int(opts['m']),i0=int(opts['i0']),runs=int(opts['runs']),seed=int(opts['seed']),
                customs={k:customs[k] for k in layouts if k in customs})
    return opts,{k:maps[k] for k in layouts}
def system_for(opts):
    p=opts['params']
    variety=tuple(cm.Variety(name,cm.HostTransmission(p['acquisition'][i],p['inoculation'][i]),
        cm.PlantParameters(p['gamma'][i],p['rho'][i]),cm.YieldParameters(p['yield_healthy'][i],p['yield_infected'][i])) for i,name in enumerate(opts.get('varietyNames',['SUSC','RES'])))
    return cm.CropMixSystem(variety,cm.VectorParameters(p['omega'],p['sigma']),cm.PathogenParameters(p['clearance']),cm.ExponentialKernel(opts['a']))
def experiment(key, opts, cultivar, kernel):
    N=opts['N'];field_spec=opts.get('field');M=len(cultivar);v=opts['m'];i0=opts['i0'];n=opts['runs'];a=opts['a'];seed=opts['seed']
    names=opts.get('varietyNames',['SUSC','RES'])
    field=cm.Field.rectangular(N,N,spacing=opts['spacing']) if field_spec is None else field_geometry(field_spec,opts['spacing'])[0]
    design=cm.MixtureDesign(field,tuple(np.where(cultivar==0,names[0],names[1]).tolist()))
    system=system_for(opts);system.validate_design(design)
    token=key if key not in opts['customs'] else 'custom_'+hashlib.sha256(cultivar.tobytes()).hexdigest()
    geometry_token='' if field_spec is None else '|geometry:'+hashlib.sha256(json.dumps(field_spec,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    stream=seed_for(seed,a,v,i0,token+geometry_token); site_stream=seed_for(seed,a,v,i0,'shared'+geometry_token) if opts.get('paired') else stream
    sites=pb.random_initial_sites(n,M,i0,site_stream); ev=pb.event_seeds(stream,n)
    obs=np.linspace(0.,opts['duration'],61)
    kernel_inputs=(N,cultivar,kernel.balance,kernel.displacement_dr,kernel.displacement_dc,kernel.displacement_cdf) if field_spec is None else (-M,cultivar,np.ones(M),np.empty(0),np.empty(0),np.empty(0))
    args=(*kernel_inputs,v,sites,obs,float(opts['duration']),ev,*biological_inputs(system))
    y,fi,inc,vec,inc_s,inc_r,states,counts=pb.batch_publication_ssa(*args)
    ns=design.counts.get(names[0],0);nr=design.counts.get(names[1],0)
    def count(a,d):return np.rint(a*d).astype(int).tolist() if d else [0]*61
    reps=[dict(initial=start.tolist(),eventSeed=int(event),events=int(n_events),final=state.tolist(),incidence=count(it,M),susc=count(st,ns),res=count(rt,nr),vectors=count(vt,M*v),yieldTHa=float(yi)) for start,event,n_events,state,it,st,rt,vt,yi in zip(sites,ev,counts,states,inc,inc_s,inc_r,vec,y)]
    return dict(stream=stream,siteSeed=site_stream+31337,reps=reps)
