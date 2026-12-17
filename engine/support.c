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
