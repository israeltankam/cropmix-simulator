"""Generate WASM from the pinned Cropmix 0.2.0 event loop. Instrument plant transitions only."""
import ast as A,pathlib as P,hashlib,subprocess,sys
import cropmix
from cropmix import publication_backend as backend
assert cropmix.__version__=='0.2.0'
source=P.Path(backend.__file__).read_bytes()
assert hashlib.sha256(source).hexdigest()=='c5f6d42fac6cdcbd3a42827589b9cb1aab8fa6d5f1c9406bb69173879702a678'
nodes={x.name:x for x in A.parse(source).body if isinstance(x,A.FunctionDef)}
array_names='tree values cdf drs dcs displacement_cdf balance plant_state cultivar vir_total acquisition inoculation gamma rho inoc_rates prog_rates rogue_rates acq_rates inoc_tree prog_tree rogue_tree acq_tree vir_tree incidence vector_prevalence incidence_susc incidence_res'.split()
int_vars=set('idx n i bit nxt low high middle row col k rr cc destination variety state obs_index n_sites infectious infectious_susc infectious_res n_susc n_res n_obs final_infectious site origin source source_total ticket destination_total destination_healthy reciprocal_origin'.split())
def typ(x):return 'double *' if x in array_names else ('int ' if x in int_vars or x in ['vectors_per_plant','N'] else 'double ')
def expr(e):
    if isinstance(e,A.Name):return e.id
    if isinstance(e,A.Constant):return str(int(e.value)) if isinstance(e.value,bool) else repr(e.value)
    if isinstance(e,A.BinOp):
        if isinstance(e.op,A.Div):return '((double)('+expr(e.left)+') / '+expr(e.right)+')'
        op={A.Add:'+',A.Sub:'-',A.Mult:'*',A.FloorDiv:'/',A.BitAnd:'&',A.LShift:'<<'}[type(e.op)]
        return '('+expr(e.left)+' '+op+' '+expr(e.right)+')'
    if isinstance(e,A.UnaryOp):return '(-'+expr(e.operand)+')'
    if isinstance(e,A.Compare):
        op={A.Lt:'<',A.Gt:'>',A.LtE:'<=',A.GtE:'>=',A.Eq:'==',A.NotEq:'!='}[type(e.ops[0])]
        return '('+expr(e.left)+op+expr(e.comparators[0])+')'
    if isinstance(e,A.BoolOp):return '('+(' && ' if isinstance(e.op,A.And) else ' || ').join(map(expr,e.values))+')'
    if isinstance(e,A.IfExp):return '('+expr(e.test)+'?'+expr(e.body)+':'+expr(e.orelse)+')'
    if isinstance(e,A.Subscript):
        if isinstance(e.value,A.Attribute) and e.value.attr=='shape':return {'cdf':'offset_count','initial_sites':'initial_count','observation_times':'OBS_COUNT'}.get(expr(e.value.value),'site_count')
        if isinstance(e.slice,A.Tuple):return expr(e.value)+''.join('['+expr(i)+']' for i in e.slice.elts)
        return expr(e.value)+'['+expr(e.slice)+']'
    if isinstance(e,A.Attribute) and e.attr=='nan':return '__builtin_nan("")'
    if isinstance(e,A.Call):
        f=A.unparse(e.func); name={'np.random.seed':'seed_rng','np.random.random':'rnd','np.random.randint':'ticket_for','int':'(int)','math.log':'ln','max':'maximum','np.max':'max_sites'}.get(f,f)
        return name+'('+','.join(map(expr,e.args))+')'
    raise TypeError(A.dump(e))
def emit(block,indent=1):
    out=[]
    def add(x):out.append('    '*indent+x)
    for s in block:
        if isinstance(s,A.Expr) and isinstance(s.value,A.Constant):continue
        if isinstance(s,A.Expr):add(expr(s.value)+';')
        elif isinstance(s,A.Assign):
            name=expr(s.targets[0])
            if isinstance(s.value,A.Call) and A.unparse(s.value.func) in ('np.zeros','np.empty'):continue
            if isinstance(s.value,A.Call) and A.unparse(s.value.func)=='_build_fenwick':
                add('_build_fenwick('+name+','+expr(s.value.args[0])+');');continue
            add(name+' = '+('site_count' if name=='n_sites' and expr(s.value)=='(N * N)' else expr(s.value))+';')
            if name=='infectious' and isinstance(s.value,A.Constant) and s.value.value==0:
                add('if(save_snapshots) for(int j=0;j<site_count;++j) snapshots[obs_index*snapshot_stride+j/4] |= ((unsigned char) plant_state[j]) << (2*(j%4));')
            if name=='plant_state[site]':
                assert s.value.value in (0,1,2)
                if s.value.value==1:add('latent_times[site]=time_now;')
                elif s.value.value==2:add('infectious_times[site]=time_now;')
                else:add('latent_times[site]=-1.; infectious_times[site]=-1.;')
            if name=='plant_state[initial_sites[k]]':add('infectious_times[initial_sites[k]]=0.;')
        elif isinstance(s,A.AugAssign):add(expr(s.target)+{A.Add:' += ',A.Sub:' -= ',A.LShift:' <<= ',A.RShift:' >>= ',A.Div:' /= '}[type(s.op)]+expr(s.value)+';')
        elif isinstance(s,(A.While,A.For,A.If)):
            if isinstance(s,A.For):
                v=expr(s.target);add('for('+v+'=0;'+v+'<'+expr(s.iter.args[0])+';'+v+'++){')
            else:add(('while' if isinstance(s,A.While) else 'if')+'('+expr(s.test)+'){')
            out.append(emit(s.body,indent+1))
            if s.orelse:add('}else{');out.append(emit(s.orelse,indent+1))
            add('}')
        elif isinstance(s,A.Continue):add('continue;')
        elif isinstance(s,A.Break):add('break;')
        elif isinstance(s,A.Return):
            if isinstance(s.value,A.Tuple):add('output[0]=event_count; output[1]=final_yield; output[2]=final_incidence;')
            elif expr(s.value)!='tree':add('return '+expr(s.value)+';')
        else:raise TypeError(A.dump(s))
    return '\n'.join(out)
c=P.Path('engine/support.c').read_text()
for f in ['_fw_add','_fw_total','_fw_find','_build_fenwick','_cdf_index','_sample_balanced_destination','_update_site_rates','_record_state','_single_publication_ssa']:
    node=nodes[f];args=[a.arg for a in node.args.args]
    var={e.id for e in A.walk(node) if isinstance(e,A.Name) and isinstance(e.ctx,A.Store)}-set(args)
    if f=='_single_publication_ssa':
        c+='''
__attribute__((export_name("simulate"))) void simulate(void){
    const int N=(int)input[0],vectors_per_plant=(int)input[1],initial_count=(int)input[2];
    const unsigned int event_seed=(unsigned int)input[3];
    const double duration=input[4];
    site_count=N<0?-N:N*N; offset_count=N<0?0:(2*N-1)*(2*N-1)-1;
    static int initial_sites[MAX_SITES], vir[MAX_SITES][2];
    memset(vir,0,site_count*sizeof(vir[0]));
    double *cultivar=input+5,*balance=cultivar+site_count,*drs=balance+site_count;
    double *dcs=drs+offset_count,*displacement_cdf=dcs+offset_count;
    double *startSites=displacement_cdf+offset_count;
    for(int z=0;z<initial_count;z++)initial_sites[z]=(int)startSites[z];
    double *acquisition=startSites+initial_count,*inoculation=acquisition+2,*gamma=inoculation+2,*rho=gamma+2;
    const double sigma=rho[2],omega=rho[3],clearance=rho[4];
    double *yield_healthy=rho+5,*yield_infected=yield_healthy+2,*observation_times=yield_infected+2;
    double *incidence=output+3,*vector_prevalence=incidence+OBS_COUNT,*incidence_susc=vector_prevalence+OBS_COUNT,*incidence_res=incidence_susc+OBS_COUNT;
    double *plant_state=incidence_res+OBS_COUNT;
    latent_times=plant_state+site_count;infectious_times=latent_times+site_count;
    for(int z=0;z<site_count;z++){plant_state[z]=0.;latent_times[z]=-1.;infectious_times[z]=-1.;}
    save_snapshots=(rho[0]!=0.0||rho[1]!=0.0);
    snapshot_stride=(site_count+3)/4;
    if(save_snapshots) memset(snapshots,0,snapshot_stride*OBS_COUNT);
'''
        for x in sorted(var.intersection(array_names)-{'plant_state','incidence','vector_prevalence','incidence_susc','incidence_res'}):c+='    static double '+x+'[MAX_SITES]; memset('+x+',0,site_count*sizeof(double));\n'
    else:
        if f=='_build_fenwick':args.insert(0,'tree')
        ret={'_fw_total':'double','_fw_find':'int','_cdf_index':'int','_sample_balanced_destination':'int'}.get(f,'void')
        c+='\nstatic inline '+ret+' '+f+'('+','.join(typ(a)+a for a in args)+'){\n'
    if f=='_sample_balanced_destination':
        # The arbitrary-coordinate kernel comes directly from ExponentialKernel.prepare.
        # Its destination CDF is sampled using the same binary search as simulation.py.
        c+="""    if(N<0){
        double u=rnd(); int low=0,high=site_count-1;
        double *cdf=dense_cdf+source*site_count;
        while(low<high){int middle=(low+high)/2; if(u<=cdf[middle]) high=middle; else low=middle+1;}
        return low;
    }
"""
    for x in sorted(var-set(array_names)-{'vir'}):c+='    '+typ(x)+x+';\n'
    c+=emit(node.body)+'\n}\n'
P.Path('engine/ssa.c').write_text(c)
subprocess.run([sys.argv[1],'cc','-target','wasm32-freestanding','-Wno-parentheses-equality','-ffp-contract=off','-fno-builtin','-O3','-nostdlib','-Wl,--no-entry','-Wl,--export-memory','-Wl,--strip-all','engine/ssa.c','-o','dist/ssa.wasm'],check=True)
