import io,os,json,time,base64,glob,urllib.request,zipfile,numpy as np,onnxruntime as ort
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
def get(u):
    for _ in range(3):
        try: return urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'probe'}),timeout=120).read()
        except Exception as e: err=e
    raise err
z=zipfile.ZipFile(io.BytesIO(get('https://github.com/ultralytics/assets/releases/download/v0.0.0/coco128.zip')))
P={n[:-4][-6:]:n for n in z.namelist() if n.endswith('.jpg')}
SET='000036 000110 000165 000241 000294 000326 000328 000389 000395 000436 000446 000459 000474 000510 000529 000536'.split()
IMG={i:Image.open(io.BytesIO(z.read(P[i]))).convert('RGB') for i in SET}
H='https://huggingface.co/'
CAND=[x.split('|') for x in os.environ['MODELS'].split()]
def fetch(c):
    try:
        r,f=c; n=(r+f).replace('/','_'); open(n,'wb').write(get(f'{H}{r}/resolve/main/{f}'))
        try: cfg=json.loads(get(f'{H}{r}/resolve/main/preprocessor_config.json'))
        except Exception: cfg={}
        return n,cfg
    except Exception as e: return None,str(e)
for r in sorted({c[0] for c in CAND}):
    try:
        t=json.loads(get(f'{H}api/models/{r}?blobs=true')); print('REPO',r,(t.get('cardData') or {}).get('license'),[(s['rfilename'],round((s.get('size') or 0)/1e6,1)) for s in t['siblings'] if s['rfilename'].endswith('.onnx')],flush=True)
    except Exception as e: print('REPO',r,e)
with ThreadPoolExecutor(6) as ex: R=list(ex.map(fetch,CAND))
for (r,f),(n,cfg) in zip(CAND,R):
    k=(r.split('/')[1]+'_'+os.path.basename(f)[:-5])
    if not n: print('FEIL',k,cfg); continue
    try:
        s=ort.InferenceSession(n,providers=['CPUExecutionProvider']); i0=s.get_inputs()[0]
        print('MODELL',k,i0.shape,i0.type,json.dumps({x:cfg.get(x) for x in('size','image_mean','image_std','do_normalize','rescale_factor','size_divisibility','do_pad')}),flush=True)
        T=[]
        for q in SET:
            im=IMG[q]; sz=cfg.get('size') or {}
            if 'shortest_edge' in sz or 'modnet' in k.lower():
                e=sz.get('shortest_edge',512); m=e/min(im.size); w,h=[max(32,int(v*m)//32*32) for v in im.size]
            else: w,h=sz.get('width',1024),sz.get('height',1024)
            if isinstance(i0.shape[2],int): h,w=i0.shape[2],i0.shape[3]
            x=np.asarray(im.resize((w,h),2)).astype(np.float32)*(cfg.get('rescale_factor') or 1/255)
            if cfg.get('do_normalize',True): x=(x-np.array(cfg.get('image_mean',[.5]*3)))/np.array(cfg.get('image_std',[1]*3))
            x=x.transpose(2,0,1)[None].astype(np.float16 if '16' in i0.type else np.float32)
            t=time.time(); o=s.run(None,{i0.name:x}); T.append(time.time()-t)
            y=np.squeeze(o[-1] if 'BiRef' in k else o[0]).astype(np.float32)
            if y.ndim==3: y=y[0]
            if y.min()<-1e-3 or y.max()>1.001: y=1/(1+np.exp(-y))
            b=io.BytesIO(); Image.fromarray((np.clip(y,0,1)*255).astype(np.uint8)).resize(im.size,2).save(b,'PNG',optimize=True); print('MASKE',k,q,base64.b64encode(b.getvalue()).decode())
        print('TID',k,round(float(np.median(T)),2),flush=True); del s; os.remove(n)
    except Exception as e: print('FEIL',k,str(e)[:300],flush=True)
