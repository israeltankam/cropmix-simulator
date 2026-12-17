// Fixed-capacity buffers, runtime square side up to 100 and 61 observations.
#include <stdint.h>
#define MAX_SIDE 100
#define MAX_DENSE 1600
#define MAX_SITES (MAX_SIDE*MAX_SIDE)
#define MAX_OFFSETS ((2*MAX_SIDE-1)*(2*MAX_SIDE-1)-1)
#define OBS_COUNT 61
#define MAX_INPUT (5+3*MAX_SITES+3*MAX_OFFSETS+15+OBS_COUNT)
#define MAX_OUTPUT (3+4*OBS_COUNT+3*MAX_SITES)
#define MAX_SNAPSHOT ((MAX_SITES+3)/4*OBS_COUNT)
typedef unsigned int u32;
static u32 mt[624];
static int next;
static int site_count,offset_count,save_snapshots,snapshot_stride;
static double input[MAX_INPUT],output[MAX_OUTPUT];
static double dense_cdf[MAX_DENSE*MAX_DENSE];
__attribute__((export_name("denseData"))) double *denseData(void) {return dense_cdf;}
static unsigned char snapshots[MAX_SNAPSHOT];
static double *latent_times,*infectious_times;
static void seed_rng(u32 seed) {
    mt[0]=seed;
    for(int i=1;i<624;++i) mt[i]=1812433253u*(mt[i-1]^(mt[i-1]>>30))+i;
    next=624;
}
static inline u32 uint32(void){
    if(next==624){
        for(int i=0;i<624;i++) {
            u32 y=(mt[i]&0x80000000u)|(mt[(i+1)%624]&0x7fffffffu);
            mt[i]=mt[(i+397)%624]^(y>>1)^((y&1)?0x9908b0dfu:0);
        }
        next=0;
    }
    u32 t=mt[next++]; t^=t>>11; t^=(t<<7)&0x9d2c5680u; t^=(t<<15)&0xefc60000u; t^=t>>18;
    return t;
}
static inline double rnd(void) {
    u32 a=uint32()>>5, b=uint32()>>6;
    return (a*67108864.0+b)/9007199254740992.0;
}
static inline int ticket_for(int n) {
    if(n<=1) return 0;
    u32 mask=0xffffffffu>>__builtin_clz((u32)(n-1)), v;
    do v=uint32()&mask; while(v>=(u32)n);
    return (int)v;
}
__attribute__((import_module("env"),import_name("log"))) extern double ln(double);
static inline double maximum(double a,double b){return a>b?a:b;}
static inline double max_sites(double *v){
    double high=v[0];for(int i=1;i<site_count;++i) high=maximum(high,v[i]); return high;
}
__attribute__((export_name("data"))) double *data(void) {return input;}
__attribute__((export_name("outdata"))) double *outdata(void) {return output;}
__attribute__((export_name("snapshotdata"))) unsigned char *snapshotdata(void) {return snapshots;}
void *memset(void *d, int c, __SIZE_TYPE__ n) {
    volatile unsigned char *p=d; while(n--)*p++=(unsigned char)c; return d;
}

static inline void _fw_add(double *tree,int idx,double delta){
    int i;
    int n;
    n = site_count;
    i = (idx + 1);
    while((i<=n)){
        tree[(i - 1)] += delta;
        i += (i & (-i));
    }
}

static inline double _fw_total(double *tree){
    int i;
    double s;
    s = 0.0;
    i = site_count;
    while((i>0)){
        s += tree[(i - 1)];
        i -= (i & (-i));
    }
    return s;
}

static inline int _fw_find(double *tree,double target){
    int bit;
    double cumulative;
    int idx;
    int n;
    int nxt;
    n = site_count;
    idx = 0;
    bit = 1;
    while(((bit << 1)<=n)){
        bit <<= 1;
    }
    cumulative = 0.0;
    while(bit){
        nxt = (idx + bit);
        if(((nxt<=n) && ((cumulative + tree[(nxt - 1)])<=target))){
            cumulative += tree[(nxt - 1)];
            idx = nxt;
        }
        bit >>= 1;
    }
    if((idx>=n)){
        idx = (n - 1);
    }
    return idx;
}

static inline void _build_fenwick(double *tree,double *values){
    int i;
    for(i=0;i<site_count;i++){
        _fw_add(tree,i,values[i]);
    }
}

static inline int _cdf_index(double *cdf,double u){
    int high;
    int low;
    int middle;
    low = 0;
    high = (offset_count - 1);
    while((low<high)){
        middle = ((low + high) / 2);
        if((u<=cdf[middle])){
            high = middle;
        }else{
            low = (middle + 1);
        }
    }
    return low;
}

static inline int _sample_balanced_destination(int source,int N,double *drs,double *dcs,double *displacement_cdf,double *balance,double max_balance){
    if(N<0){
        double u=rnd(); int low=0,high=site_count-1;
        double *cdf=dense_cdf+source*site_count;
        while(low<high){int middle=(low+high)/2; if(u<=cdf[middle]) high=middle; else low=middle+1;}
        return low;
    }
    int cc;
    int col;
    int destination;
    int k;
    int row;
    int rr;
    row = (source / N);
    col = (source - (row * N));
    while(1){
        k = _cdf_index(displacement_cdf,rnd());
        rr = (row + drs[k]);
        cc = (col + dcs[k]);
        if(((rr<0) || (rr>=N) || (cc<0) || (cc>=N))){
            continue;
        }
        destination = ((rr * N) + cc);
        if((rnd()<=((double)(balance[destination]) / max_balance))){
            return destination;
        }
    }
}

static inline void _update_site_rates(int i,double *plant_state,double *cultivar,double *vir_total,int vectors_per_plant,double *acquisition,double *inoculation,double *gamma,double *rho,double *inoc_rates,double *prog_rates,double *rogue_rates,double *acq_rates,double *inoc_tree,double *prog_tree,double *rogue_tree,double *acq_tree){
    int state;
    int variety;
    if((inoc_rates[i]!=0.0)){
        _fw_add(inoc_tree,i,(-inoc_rates[i]));
    }
    if((prog_rates[i]!=0.0)){
        _fw_add(prog_tree,i,(-prog_rates[i]));
    }
    if((rogue_rates[i]!=0.0)){
        _fw_add(rogue_tree,i,(-rogue_rates[i]));
    }
    if((acq_rates[i]!=0.0)){
        _fw_add(acq_tree,i,(-acq_rates[i]));
    }
    inoc_rates[i] = 0.0;
    prog_rates[i] = 0.0;
    rogue_rates[i] = 0.0;
    acq_rates[i] = 0.0;
    variety = cultivar[i];
    state = plant_state[i];
    if((state==0)){
        inoc_rates[i] = (inoculation[variety] * vir_total[i]);
        if((inoc_rates[i]!=0.0)){
            _fw_add(inoc_tree,i,inoc_rates[i]);
        }
    }else{
        if((state==1)){
            prog_rates[i] = gamma[variety];
            if((prog_rates[i]!=0.0)){
                _fw_add(prog_tree,i,prog_rates[i]);
            }
        }else{
            rogue_rates[i] = rho[variety];
            acq_rates[i] = (acquisition[variety] * (vectors_per_plant - vir_total[i]));
            if((rogue_rates[i]!=0.0)){
                _fw_add(rogue_tree,i,rogue_rates[i]);
            }
            if((acq_rates[i]!=0.0)){
                _fw_add(acq_tree,i,acq_rates[i]);
            }
        }
    }
}

static inline void _record_state(int obs_index,double *plant_state,double *cultivar,double *vir_total,int vectors_per_plant,double *incidence,double *vector_prevalence,double *incidence_susc,double *incidence_res,int n_susc,int n_res){
    int i;
    int infectious;
    int infectious_res;
    int infectious_susc;
    int n_sites;
    double viruliferous;
    n_sites = site_count;
    infectious = 0;
    if(save_snapshots) for(int j=0;j<site_count;++j) snapshots[obs_index*snapshot_stride+j/4] |= ((unsigned char) plant_state[j]) << (2*(j%4));
    infectious_susc = 0;
    infectious_res = 0;
    viruliferous = 0.0;
    for(i=0;i<n_sites;i++){
        if((plant_state[i]==2)){
            infectious += 1;
            if((cultivar[i]==0)){
                infectious_susc += 1;
            }else{
                infectious_res += 1;
            }
        }
        viruliferous += vir_total[i];
    }
    incidence[obs_index] = ((double)(infectious) / n_sites);
    vector_prevalence[obs_index] = ((double)(viruliferous) / (n_sites * vectors_per_plant));
    incidence_susc[obs_index] = ((n_susc>0)?((double)(infectious_susc) / n_susc):__builtin_nan(""));
    incidence_res[obs_index] = ((n_res>0)?((double)(infectious_res) / n_res):__builtin_nan(""));
}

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
    static double acq_rates[MAX_SITES]; memset(acq_rates,0,site_count*sizeof(double));
    static double acq_tree[MAX_SITES]; memset(acq_tree,0,site_count*sizeof(double));
    static double inoc_rates[MAX_SITES]; memset(inoc_rates,0,site_count*sizeof(double));
    static double inoc_tree[MAX_SITES]; memset(inoc_tree,0,site_count*sizeof(double));
    static double prog_rates[MAX_SITES]; memset(prog_rates,0,site_count*sizeof(double));
    static double prog_tree[MAX_SITES]; memset(prog_tree,0,site_count*sizeof(double));
    static double rogue_rates[MAX_SITES]; memset(rogue_rates,0,site_count*sizeof(double));
    static double rogue_tree[MAX_SITES]; memset(rogue_tree,0,site_count*sizeof(double));
    static double vir_total[MAX_SITES]; memset(vir_total,0,site_count*sizeof(double));
    static double vir_tree[MAX_SITES]; memset(vir_tree,0,site_count*sizeof(double));
    double acq_total;
    double clearance_total;
    int destination;
    int destination_healthy;
    int destination_total;
    double draw;
    double event_count;
    double event_time;
    double final_incidence;
    int final_infectious;
    double final_yield;
    int i;
    double inoc_total;
    int k;
    double max_balance;
    double mortality_total;
    double movement_total;
    int n_obs;
    int n_res;
    int n_sites;
    int n_susc;
    int obs_index;
    int origin;
    double prog_total;
    int reciprocal_origin;
    double reciprocal_ticket;
    double rogue_total;
    int site;
    int source;
    int source_total;
    double target;
    double threshold;
    int ticket;
    double time_now;
    double total_rate;
    double total_vir;
    int variety;
    double waiting;
    seed_rng(event_seed);
    n_sites = site_count;
    for(k=0;k<initial_count;k++){
        plant_state[initial_sites[k]] = 2;
        infectious_times[initial_sites[k]]=0.;
    }
    n_susc = 0;
    n_res = 0;
    for(i=0;i<n_sites;i++){
        variety = cultivar[i];
        if((variety==0)){
            n_susc += 1;
        }else{
            n_res += 1;
        }
        if((plant_state[i]==1)){
            prog_rates[i] = gamma[variety];
        }else{
            if((plant_state[i]==2)){
                rogue_rates[i] = rho[variety];
                acq_rates[i] = (acquisition[variety] * vectors_per_plant);
            }
        }
    }
    _build_fenwick(inoc_tree,inoc_rates);
    _build_fenwick(prog_tree,prog_rates);
    _build_fenwick(rogue_tree,rogue_rates);
    _build_fenwick(acq_tree,acq_rates);
    _build_fenwick(vir_tree,vir_total);
    n_obs = OBS_COUNT;
    obs_index = 0;
    time_now = 0.0;
    event_count = 0;
    max_balance = max_sites(balance);
    while(((obs_index<n_obs) && (observation_times[obs_index]<=0.0))){
        _record_state(obs_index,plant_state,cultivar,vir_total,vectors_per_plant,incidence,vector_prevalence,incidence_susc,incidence_res,n_susc,n_res);
        obs_index += 1;
    }
    while((time_now<duration)){
        inoc_total = _fw_total(inoc_tree);
        prog_total = _fw_total(prog_tree);
        rogue_total = _fw_total(rogue_tree);
        acq_total = _fw_total(acq_tree);
        total_vir = _fw_total(vir_tree);
        movement_total = (sigma * total_vir);
        mortality_total = (omega * total_vir);
        clearance_total = (clearance * total_vir);
        total_rate = ((((((inoc_total + prog_total) + rogue_total) + acq_total) + movement_total) + mortality_total) + clearance_total);
        if((total_rate<=0.0)){
            break;
        }
        waiting = ((double)((-ln(maximum(rnd(),1e-15)))) / total_rate);
        event_time = (time_now + waiting);
        while(((obs_index<n_obs) && (observation_times[obs_index]<event_time))){
            _record_state(obs_index,plant_state,cultivar,vir_total,vectors_per_plant,incidence,vector_prevalence,incidence_susc,incidence_res,n_susc,n_res);
            obs_index += 1;
        }
        if((event_time>duration)){
            time_now = duration;
            break;
        }
        time_now = event_time;
        draw = (rnd() * total_rate);
        if((draw<inoc_total)){
            site = _fw_find(inoc_tree,(rnd() * inoc_total));
            plant_state[site] = 1;
            latent_times[site]=time_now;
            _update_site_rates(site,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
            event_count += 1;
            continue;
        }
        threshold = (inoc_total + prog_total);
        if((draw<threshold)){
            site = _fw_find(prog_tree,(rnd() * prog_total));
            plant_state[site] = 2;
            infectious_times[site]=time_now;
            _update_site_rates(site,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
            event_count += 1;
            continue;
        }
        threshold += rogue_total;
        if((draw<threshold)){
            site = _fw_find(rogue_tree,(rnd() * rogue_total));
            plant_state[site] = 0;
            latent_times[site]=-1.; infectious_times[site]=-1.;
            _update_site_rates(site,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
            event_count += 1;
            continue;
        }
        threshold += acq_total;
        if((draw<threshold)){
            site = _fw_find(acq_tree,(rnd() * acq_total));
            origin = cultivar[site];
            vir[site][origin] += 1;
            vir_total[site] += 1.0;
            _fw_add(vir_tree,site,1.0);
            _update_site_rates(site,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
            event_count += 1;
            continue;
        }
        threshold += movement_total;
        if((draw<threshold)){
            source = _fw_find(vir_tree,(rnd() * total_vir));
            source_total = (int)(vir_total[source]);
            ticket = ticket_for(source_total);
            origin = ((ticket<vir[source][0])?0:1);
            destination = _sample_balanced_destination(source,N,drs,dcs,displacement_cdf,balance,max_balance);
            destination_total = (int)(vir_total[destination]);
            destination_healthy = (vectors_per_plant - destination_total);
            reciprocal_ticket = (rnd() * vectors_per_plant);
            if((reciprocal_ticket<destination_healthy)){
                vir[source][origin] -= 1;
                vir[destination][origin] += 1;
                vir_total[source] -= 1.0;
                vir_total[destination] += 1.0;
                _fw_add(vir_tree,source,(-1.0));
                _fw_add(vir_tree,destination,1.0);
                _update_site_rates(source,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
                _update_site_rates(destination,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
            }else{
                target = (reciprocal_ticket - destination_healthy);
                reciprocal_origin = ((target<vir[destination][0])?0:1);
                if(((reciprocal_origin!=origin) && (rnd()<0.5))){
                    vir[source][origin] -= 1;
                    vir[source][reciprocal_origin] += 1;
                    vir[destination][reciprocal_origin] -= 1;
                    vir[destination][origin] += 1;
                }
            }
            event_count += 1;
            continue;
        }
        threshold += mortality_total;
        if((draw<threshold)){
            source = _fw_find(vir_tree,(rnd() * total_vir));
            source_total = (int)(vir_total[source]);
            ticket = ticket_for(source_total);
            origin = ((ticket<vir[source][0])?0:1);
            vir[source][origin] -= 1;
            vir_total[source] -= 1.0;
            _fw_add(vir_tree,source,(-1.0));
            _update_site_rates(source,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
            event_count += 1;
            continue;
        }
        source = _fw_find(vir_tree,(rnd() * total_vir));
        source_total = (int)(vir_total[source]);
        ticket = ticket_for(source_total);
        origin = ((ticket<vir[source][0])?0:1);
        vir[source][origin] -= 1;
        vir_total[source] -= 1.0;
        _fw_add(vir_tree,source,(-1.0));
        _update_site_rates(source,plant_state,cultivar,vir_total,vectors_per_plant,acquisition,inoculation,gamma,rho,inoc_rates,prog_rates,rogue_rates,acq_rates,inoc_tree,prog_tree,rogue_tree,acq_tree);
        event_count += 1;
    }
    while((obs_index<n_obs)){
        _record_state(obs_index,plant_state,cultivar,vir_total,vectors_per_plant,incidence,vector_prevalence,incidence_susc,incidence_res,n_susc,n_res);
        obs_index += 1;
    }
    final_yield = 0.0;
    final_infectious = 0;
    for(i=0;i<n_sites;i++){
        variety = cultivar[i];
        if((plant_state[i]==2)){
            final_yield += yield_infected[variety];
            final_infectious += 1;
        }else{
            final_yield += yield_healthy[variety];
        }
    }
    final_yield /= n_sites;
    final_incidence = ((double)(final_infectious) / n_sites);
    output[0]=event_count; output[1]=final_yield; output[2]=final_incidence;
}
