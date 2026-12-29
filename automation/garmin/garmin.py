# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]==3.3.10"]
# ///
"""Garmin Connect Personal API -> local Fit Log. Dry run unless --apply."""
import os, sys, math, json, uuid, argparse, http.client
from datetime import datetime, date, timedelta
from zoneinfo import ZoneInfo

def today():
    return datetime.now(ZoneInfo('Asia/Taipei')).date()

def request(path, auth, method='GET'):
    conn=http.client.HTTPSConnection('personal.connectapi.garmin.com',timeout=30)
    try:
        conn.request(method,path,headers={'Authorization':auth,'Accept':'*/*' if method=='POST' else 'application/json'})
        r=conn.getresponse()
        if r.status!=200:
            raise RuntimeError('Garmin HTTP '+str(r.status))
        body=r.read(8000000)
        if method=='POST' and not body.lstrip().startswith(b'{'):
            return body.decode('ascii').strip()
        return json.loads(body)
    finally:
        conn.close()

def client(key):
    if not isinstance(key,str) or not 1<=len(key)<=2048 or not all(32<ord(c)<127 for c in key):
        raise ValueError('invalid API key')
    result=request('/personalapitoken-service/personal-api/personal-api-key/token','ApiKey '+key,'POST')
    token=result if isinstance(result,str) else result.get('access_token') or result.get('accessToken')
    if not isinstance(token,str) or not token: raise ValueError('token format')
    def fetch(a,b):
        q='?startDate='+a+'&endDate='+b
        return tuple(request(path,'Bearer '+token) for path in (
            '/usersummary-service/v2/dailysummaries'+q,
            '/sleep-service/sleep/dailySleepSummariesByDate'+q,
            '/hrv-service/hrv/daily/'+a+'/'+b))
    return fetch

FIELDS=[dict(duration_ms='wellnessChronology.totalDurationInMillis',steps='movement.steps.value',distance_m='movement.steps.distanceInMeters',moderate_min='intensityMinutes.moderate',vigorous_min='intensityMinutes.vigorous',active_kcal='calories.burnedActive',total_kcal='calories.burnedTotal',resting_hr='heartRate.restingValue',max_hr='heartRate.maxValue',stress_avg='stress.avgLevel',bb_low='bodyBattery.minValue',bb_high='bodyBattery.maxValue',resp_avg='respiration.avgValue'),
        dict(sleep_s='sleepTimeSeconds',deep_s='deepSleepSeconds',rem_s='remSleepSeconds',awake_s='awakeSleepSeconds',sleep_score='sleepScores.overall.value'),
        dict(hrv_ms='lastNightAvg',hrv_7d_ms='weeklyAvg')]

def rows(daily,sleep,hrv,profile,a,b):
    out={}; verified=False
    if hrv.get('userProfilePk') is not None and str(hrv['userProfilePk'])!=profile: raise ValueError('profile mismatch')
    for i,items in enumerate((daily['data'],sleep,hrv['hrvSummaries'])):
        if not isinstance(items,list): raise ValueError('unexpected schema')
        seen=set()
        for item in items:
            d=item['calendarDate']
            if i==1 and d is None and not item.get('sleepWindowConfirmed') and not item.get('sleepTimeSeconds'): continue
            if not isinstance(d,str) or not a<=d<=b or str(date.fromisoformat(d))!=d or d in seen: raise ValueError('date conflict')
            seen.add(d)
            if i<2:
                if str(item[('userProfilePk','userProfilePK')[i]])!=profile: raise ValueError('profile mismatch')
                verified=True
                if item[('includesWellnessData','sleepWindowConfirmed')[i]] is not True: continue
            values={}
            for col,path in FIELDS[i].items():
                v=item
                for key in path.split('.'):
                    if v is None: break
                    v=v.get(key)
                if type(v) in (int,float) and math.isfinite(v) and v>=0: values[col]=v
            if values.get(('duration_ms','sleep_s','hrv_ms')[i],0)>0:
                out.setdefault(d,{'date':d}).update(values)
    if out and not verified: raise ValueError('unverified batch')
    return [out[k] for k in sorted(out)]

def sync(c,uid,profile,fetch,apply):
    from psycopg.types.json import Jsonb
    end=today()-timedelta(days=1); floor=date(2026,12,1)
    if not c.execute('select 1 from public.settings where user_id=%s',(uid,)).fetchone(): raise ValueError('Fit Log account')
    good={r[0] for r in c.execute('select date from garmin.daily where user_id=%s and date between %s and %s and day_ok',(uid,end-timedelta(days=13),end))}
    first=max(floor,end-timedelta(days=13))
    while first<end-timedelta(days=2) and first in good: first+=timedelta(days=1)
    count=0
    while first<=end:
        a=str(first); b=str(min(end,first+timedelta(days=6)))
        batch=rows(*fetch(a,b),profile,a,b)
        if apply and batch:
            c.execute('select garmin.sync_days(%s,%s)',(uid,Jsonb(batch)))
            saved={str(d):data for d,data in c.execute('select date,to_jsonb(t) from garmin.daily t where user_id=%s and date between %s and %s',(uid,a,b))}
            for row in batch:
                actual=saved[row['date']]
                for k,v in row.items():
                    if actual.get(k)==v: continue
                    if k in FIELDS[0] and (actual.get('duration_ms') or 0)>row.get('duration_ms',0): continue
                    raise ValueError('readback mismatch')
        count+=len(batch); first+=timedelta(days=7)
    if not count: raise ValueError('no verified records')
    return count

if __name__=='__main__':
    import psycopg
    p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');args=p.parse_args()
    try:
        uid=uuid.UUID(os.environ['FIT_LOG_USER_ID']); profile=os.environ['GARMIN_PROFILE_ID']
        if not profile.isdigit(): raise ValueError('invalid profile')
        with psycopg.connect(host='127.0.0.1',hostaddr='127.0.0.1',port=int(os.environ['FIT_DB_PORT']),dbname='postgres',user='garmin_sync',connect_timeout=5) as c:
            n=sync(c,uid,profile,client(sys.stdin.readline().strip()),args.apply)
        print('verified' if args.apply else 'dry-run',n,'days')
    except Exception as exc:
        sys.exit('sync failed: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__))
