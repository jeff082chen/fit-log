from pathlib import Path
assert Path(__file__).with_name('food.py').exists(), 'missing restricted food tool'
from food import run,request
assert run('select count(*) from public.settings')=='1'
for q in ['select birth_date from public.settings','select * from garmin.daily','select * from public.body_metrics','update public.settings set nutrition_targets=null where false']:
 try:run(q)
 except RuntimeError:continue
 raise AssertionError(q)
for bad in [{'user_id':'x'},{'item':'x','kcal':-1},{'id':1}]:
 try:request('add',rows=[bad],test=True)
 except ValueError:continue
 raise AssertionError('unsafe')
assert request('read',day='2001-01-01')['logs']==[]
assert request('test',test=True)['ok']
print('PASS: scope, read, validation, CRUD, gaps, rollback')
