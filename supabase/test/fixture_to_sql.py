"""把 v1 資料副本（精簡文字格式）轉成 v1 資料表的 INSERT。用法：python3 fixture_to_sql.py <fixture> <user_id>"""
import json, sys

def q(v):
    return 'null' if v is None else "'" + str(v).replace("'", "''") + "'"

path, uid = sys.argv[1], sys.argv[2]
out = [f"insert into auth.users (id) values ({q(uid)}) on conflict do nothing;"]
for line in open(path, encoding='utf-8'):
    line = line.rstrip('\n')
    if not line or line.startswith('#'):
        continue
    tag, rest = line.split(' ', 1)
    f = rest.split('|')
    if tag == 'W':
        sets = []
        for tok in f[5].split():
            p = tok.split(':')
            s = {'kg': float(p[0]) if p[0] else None, 'reps': int(p[1])}
            if s['kg'] is not None and s['kg'].is_integer():
                s['kg'] = int(s['kg'])
            if len(p) > 2 and p[2] == 'f':
                s['failure'] = True
            sets.append(s)
        out.append(f"insert into workouts (id,user_id,date,category,exercise,side,sets) overriding system value values "
                   f"({f[0]},{q(uid)},{q(f[1])},{q(f[2])},{q(f[3])},{q(f[4])},{q(json.dumps(sets, ensure_ascii=False))});")
    elif tag == 'L':
        out.append(f"insert into daily_logs (id,user_id,date,item,note) overriding system value values "
                   f"({f[0]},{q(uid)},{q(f[1])},{q(f[2])},{q(f[3] or None)});")
    elif tag == 'B':
        out.append(f"insert into body_metrics (user_id,date,weight,body_fat_pct,smm) values "
                   f"({q(uid)},{q(f[0])},{f[1]},{f[2]},{f[3]});")
    elif tag == 'S':
        out.append(f"insert into settings (user_id,height_cm,birth_date,cycle_targets,exercises) values "
                   f"({q(uid)},{f[0]},{q(f[1])},{q(f[2])},{q(f[3])});")
print('\n'.join(out))
