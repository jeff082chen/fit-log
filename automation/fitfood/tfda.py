"""Manual offline index builder. No HTTP and no access to personal data."""
import csv,datetime,io,json,math,os,sys,zipfile
from pathlib import Path
DB=Path.home()/'.local/share/webmaster/tfda20.json'
FIELDS='熱量 粗蛋白 粗脂肪 飽和脂肪 總碳水化合物 糖質總量 膳食纖維 鈉 水分 鈣 鐵 鉀 鎂 磷 膽固醇 反式脂肪'.split()
def build(archive):
    samples={}
    with zipfile.ZipFile(archive) as z:
        files=[i for i in z.infolist() if i.filename.endswith('.csv')]
        if len(files)!=1 or files[0].file_size>250_000_000:raise ValueError('unexpected dataset')
        for r in csv.DictReader(io.TextIOWrapper(z.open(files[0]),encoding='utf-8-sig')):
            name,key,unit=[r[k].strip() for k in ('樣品名稱','分析項','含量單位')]
            if key not in FIELDS or not name:continue
            try:value=float(r['每100克含量'])
            except ValueError:continue
            if not math.isfinite(value) or value<0:continue
            sid=r['整合編號'].strip()
            sample=samples.setdefault(sid,dict(id=sid,name=name,alias=r['俗名'][:100],description=r['內容物描述'][:160],per100g={}))
            if sample['name']!=name: raise ValueError('ambiguous sample')
            sample['per100g'][f'{key} ({unit})']=value
    if len(samples)<1000 or not any(v['name']=='白飯' for v in samples.values()):raise ValueError('incomplete data')
    import tempfile
    with tempfile.NamedTemporaryFile('w',dir=DB.parent,delete=False,encoding='utf8') as out:
        json.dump({'indexed':str(datetime.date.today()),'samples':list(samples.values())},out,ensure_ascii=False)
    os.replace(out.name,DB);print('indexed',len(samples))
def lookup(query):
    q=query.strip().casefold()
    if not q or len(q)>50:raise ValueError('請提供單一食材名稱')
    data=json.loads(DB.read_text(encoding='utf8'))
    matches=[s for s in data['samples'] if q in (s['name']+' '+s['alias']).casefold() or q==s['id'].casefold()]
    matches.sort(key=lambda s:(s['name'].casefold()!=q,len(s['name'])))
    return [dict(s,indexed=data['indexed'],source='https://data.gov.tw/dataset/8543') for s in matches[:5]]
if __name__=='__main__':build(sys.argv[1])
