import subprocess,json,datetime as dt,zoneinfo,math
from typing import Literal
import uuid
from contextlib import contextmanager
from contextvars import ContextVar

DB='webmaster-fitdb-1'
account=ContextVar('verified_user',default=None)

@contextmanager
def scope(uid):
    token=account.set(str(uuid.UUID(uid)))
    try: yield
    finally: account.reset(token)

nums='kcal protein_g fat_g sat_fat_g carbs_g sugar_g fiber_g sodium_mg'.split()
fields=set(nums+'meal note time item amount source extra'.split())
def run(sql):
    # The nutrition MCP never inherits the website role.
    role='nutrition_agent'
    if account.get():
        role='fit_web_meals'
        sql=f"SET fit.account='{account.get()}';\n"+sql
    p=subprocess.run(['/usr/local/bin/docker','exec','-i',DB,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U',role,'-d','postgres'],input="SET statement_timeout='6s';\n"+sql+';\n',capture_output=True,text=True,timeout=15)
    if p.returncode:raise RuntimeError('資料庫未確認成功；先按日期重新查詢，勿直接重送')
    return p.stdout.strip()
def dateval(x):return dt.date.fromisoformat(x)
def edit_many(day, originals, changes):
    """Website only. Lock in ID order and apply every patch or none."""
    day = dateval(day).isoformat()
    ids = [r['id'] for r in originals]
    if not 2 <= len(ids) == len(changes) <= 40 or len(set(ids)) != len(ids):
        raise ValueError('請核對筆數與編號')
    if not all(c and set(c) <= fields for c in changes):
        raise ValueError('欄位不符')
    pairs = [dict(id=r['id'], prior=r, patch=c) for r, c in zip(originals, changes)]
    data = json.dumps(pairs, ensure_ascii=False, allow_nan=False).encode()
    if len(data) > 500000:
        raise ValueError('資料過長')
    cols = sorted(set().union(*changes))
    assignments = ','.join(f'{k}=(jsonb_populate_record(a,p.patch)).{k}' for k in cols)
    # The count gate rejects missing or changed rows. The final assertion also
    # rolls back if a trigger suppresses just part of the UPDATE.
    result = run(f"""BEGIN;
        WITH p AS MATERIALIZED (
            SELECT * FROM jsonb_to_recordset(convert_from(decode('{data.hex()}','hex'),'UTF8')::jsonb)
            AS x(id bigint, prior jsonb, patch jsonb)
        ), locked AS MATERIALIZED (
            SELECT a.id FROM public.food_logs a JOIN p USING(id)
            WHERE a.date='{day}' AND (to_jsonb(a)-'user_id'-'client_id'-'created_at'-'updated_at')=p.prior
            ORDER BY a.id FOR UPDATE OF a
        ), changed AS (
            UPDATE public.food_logs a SET {assignments} FROM p
            WHERE a.id=p.id AND a.date='{day}' AND (SELECT count(*) FROM locked)={len(ids)}
            RETURNING a.id
        )
        SELECT coalesce(json_agg(id),'[]'), 1 / ((count(*) IN (0,{len(ids)}))::int) FROM changed;
        COMMIT""")
    return json.loads(result.split('|')[0])


def request(action,day='',end='',rows=None,record_id=0,test=False,*,request_key=None,expected=None):
    today=dt.datetime.now(zoneinfo.ZoneInfo('Asia/Taipei')).date()
    d=dateval(day) if day else today
    last=dateval(end) if end else d
    if not 0<=(last-d).days<=30 or (action!='read' and (d>today or last!=d)):raise ValueError('請核對日期，最多查 31 天')
    sql='BEGIN; '
    if action=='test' and test:
        return json.loads(run(r'''BEGIN;
        INSERT INTO public.food_logs(user_id,date,item,amount,kcal,source) SELECT user_id,'2001-01-01','test','1',1,'估算' FROM public.settings RETURNING id AS lid \gset
        UPDATE public.food_logs SET kcal=2 WHERE id=:lid;
        SELECT json_build_object('ok',kcal=2) FROM public.food_logs WHERE id=:lid;
        DELETE FROM public.food_logs WHERE id=:lid;
        INSERT INTO public.food_gaps(user_id,date,meal) SELECT user_id,'2001-01-01','早餐' FROM public.settings RETURNING id AS gid \gset
        DELETE FROM public.food_gaps WHERE id=:gid;ROLLBACK'''))
    table='food_gaps' if action in ('gap','clear_gap') else 'food_logs'
    if action in ('edit','delete','clear_gap'):
        if type(record_id)!=int or record_id<=0:raise ValueError('先查唯一 id')
        where=f"date='{d}' AND id={record_id}"
    guard=''
    if expected is not None and action in ('edit','delete'):
        snapshot=json.dumps(expected,allow_nan=False).encode().hex()
        guard=f" AND (to_jsonb(a)-'user_id'-'client_id'-'created_at'-'updated_at')=convert_from(decode('{snapshot}','hex'),'UTF8')::jsonb"
    if action in ('delete','clear_gap'):
        sql+=f'DELETE FROM public.{table} AS a WHERE {where}{guard} RETURNING id;'
    elif action in ('add','edit','gap'):
        if not rows or not 1<=len(rows)<=(40 if action=='add' else 1):raise ValueError('請核對品項數量')
        for row in rows:
            if not row or set(row)-(fields if action!='gap' else {'meal','note'}):raise ValueError('欄位不符')
            for k in set(row)&set(nums):
                v=row[k]
                if v is not None and (type(v) not in (float,int) or not math.isfinite(v) or v<0):raise ValueError('營養值不符')
            if action=='add' and (not all(str(row.get(k) or '').strip() for k in ['item','amount','source']) or row.get('kcal') is None):raise ValueError('缺少品項、份量、熱量或來源')
            if 'extra' in row and not isinstance(row['extra'],dict):raise ValueError('extra 必須為物件')
            if action=='add':row.setdefault('extra',{})
        if request_key and action=='add':
            rows=[dict(row,client_id=str(uuid.uuid5(uuid.UUID(request_key),str(i)))) for i,row in enumerate(rows)]
        cols=sorted(set().union(*rows)); names=','.join(cols)
        payload=json.dumps(rows,ensure_ascii=False,allow_nan=False).encode()
        if len(payload)>50000:raise ValueError('資料過長')
        source=f"jsonb_populate_recordset(NULL::public.{table},convert_from(decode('{payload.hex()}','hex'),'UTF8')::jsonb) AS x"
        if action=='edit':
            expr=','.join(f'{k}=x.{k}' for k in cols)
            sql+=f"UPDATE public.food_logs AS a SET {expr} FROM {source} WHERE a.date='{d}' AND a.id={record_id}{guard} RETURNING a.id;"
        else:
            sql+=f"INSERT INTO public.{table}(user_id,date,{names}) SELECT (SELECT user_id FROM public.settings),'{d}',"+','.join('x.'+k for k in cols)+f' FROM {source} ON CONFLICT DO NOTHING RETURNING id;'
    elif action!='read':raise ValueError('不支援')
    def query(t):return f"(SELECT coalesce(jsonb_agg(to_jsonb(a)-'user_id'-'client_id'-'created_at'-'updated_at' ORDER BY date,id),'[]') FROM public.{t} a WHERE date BETWEEN '{d}' AND '{last}')"
    sql+=f"SELECT jsonb_build_object('today','{today}','logs',{query('food_logs')},'gaps',{query('food_gaps')},'targets',(SELECT nutrition_targets FROM public.settings));"
    lines=run(sql+('ROLLBACK' if test else 'COMMIT')).splitlines()
    result=json.loads(lines[-1]);result['affected_ids']=list(map(int,lines[:-1]));return result
def meals(action:Literal['read','add','gap','edit','delete','clear_gap'],day:str='',end:str='',rows:list[dict]|None=None,record_id:int=0)->dict:
    '''本人 Fit Log。日期 YYYY-MM-DD 預設台北今日，read 可含 end。add 用 rows，每項 item,amount,kcal,source 必填，另可填 meal,time,protein_g,fat_g,carbs_g,sat_fat_g,sugar_g,fiber_g,sodium_mg,extra,note。gap 用一列 meal,note。edit 用單列變更值。edit/delete/clear_gap 必須提供原日期和 record_id。回傳 affected_ids 及日期範圍內紀錄與目標。'''
    return request(action,day,end,rows,record_id)
def composition(ingredient:str)->list[dict]:
    """唯讀食藥署公開食品營養資料，每 100 克。輸入單一食材中文名或編號；先核對生熟與描述，未列值未知。非私人帳本。"""
    from tfda import lookup
    return lookup(ingredient)
if __name__=='__main__':
    from mcp.server.fastmcp import FastMCP
    app=FastMCP('fitfood')
    app.tool()(meals)
    app.tool()(composition)
    app.run(transport='stdio')