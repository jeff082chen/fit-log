# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]==3.3.10"]
# ///
import garmin as g
import argparse, subprocess, json, sys, uuid, hashlib, os, fcntl
from datetime import date,timedelta
from pathlib import Path

home=Path.home()/'.local/share/webmaster'
def sql(statement):
    proc=subprocess.run(['/usr/local/bin/docker','exec','-i','webmaster-fitdb-1','psql','-XAtq','-v','ON_ERROR_STOP=1','-U','garmin_sync','-d','postgres'],input=statement,text=True,capture_output=True,timeout=35)
    if proc.returncode: raise RuntimeError('database transaction failed')
    return proc.stdout.strip()

def main():
    p=argparse.ArgumentParser();opts=p.add_mutually_exclusive_group()
    opts.add_argument('--apply',action='store_true');opts.add_argument('--dry-run',action='store_true');p.add_argument('--bind',action='store_true');args=p.parse_args()
    os.umask(0o077)
    lock=(home/'garmin.lock').open('a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    who=str(uuid.UUID(sql('select user_id from public.settings;')))
    today=g.today(); first=max(date(2026,12,1),today-timedelta(days=14)); end=today-timedelta(days=1)
    history=json.loads(sql(f"select coalesce(jsonb_object_agg(date,to_jsonb(d)-'user_id'),'{{}}') from garmin.daily d where user_id='{who}' and date between '{first}' and '{end}';"))
    while first<end-timedelta(days=2) and history.get(str(first),{}).get('day_ok'): first+=timedelta(days=1)
    if args.bind: first=max(date(2026,12,1),min(first,end-timedelta(days=6)))
    pin=home/'garmin.binding'; fetch=g.client(); batches=[];profile=None
    while first<=end:
        a,b=str(first),str(min(first+timedelta(days=6),end));first+=timedelta(days=7)
        daily,sleep,hrv=fetch(a,b)
        if not daily['data'] and not sleep and not hrv['hrvSummaries']:continue
        if not profile:
            ids={str(x['userProfilePk']) for x in daily['data']}|{str(x['userProfilePK']) for x in sleep if x.get('calendarDate')}
            if len(ids)!=1:raise ValueError('unverified identity')
            profile=ids.pop()
            if not profile.isdigit():raise ValueError('invalid identity')
        batch=g.rows(daily,sleep,hrv,profile,a,b)
        if batch:batches.append(batch)
    if not batches:raise ValueError('empty')
    signature=hashlib.sha256((who+':'+profile).encode()).hexdigest()
    days=[x for batch in batches for x in batch]
    matched=sum(sum(x.get(k,0)>0 and x[k]==history.get(x['date'],{}).get(k) for k in ('steps','sleep_s','hrv_ms','active_kcal','distance_m','resting_hr'))>=2 for x in days)
    if args.bind and not pin.exists():
        if matched<2 or args.apply:raise ValueError('insufficient history')
        with pin.open('x') as f:f.write(signature)
    if not pin.exists() or pin.read_text()!=signature:raise ValueError('account not bound')
    stmts=['begin;',"set local lock_timeout='5s';"]
    for batch in batches:
        raw=json.dumps(batch,allow_nan=False)
        if "'" in raw:raise ValueError('bad payload')
        stmts.append(f"do $$ begin perform garmin.sync_days('{who}','{raw}'::jsonb); end $$;")
    stmts.append(f"select coalesce(jsonb_object_agg(date,to_jsonb(d)-'user_id'),'{{}}') from garmin.daily d where user_id='{who}' and date between '{days[0]['date']}' and '{end}';")
    def verify(data):
        for x in days:
            actual=data[x['date']]
            for k,v in x.items():
                if actual.get(k)==v:continue
                if k in g.FIELDS[0] and (actual.get('duration_ms') or 0)>x.get('duration_ms',0):continue
                raise ValueError('incorrect metric')
    query='\n'.join(stmts)
    verify(json.loads(sql(query+'\nrollback;')))
    if args.apply:
        sql(query+'\ncommit;')
        verify(json.loads(sql(stmts[-1])))
    print('verified' if args.apply else 'rollback verified','days',len(days),'overlap',matched,'latest',days[-1]['date'],'yesterday included',days[-1]['date']==str(end))
    if args.apply and not any(x['date']>=str(end-timedelta(days=1)) for x in days):sys.exit('no recent data')
if __name__=='__main__':
    try:main()
    except Exception as e:
        import traceback
        sys.exit('Garmin sync failed: '+type(e).__name__+' line '+str(traceback.extract_tb(e.__traceback__)[-1].lineno)+(str(e) if type(e) is RuntimeError else ''))
