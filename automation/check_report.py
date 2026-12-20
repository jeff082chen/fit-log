"""Local only: plan all report examples read-only without printing health data."""
from render import render
import re,subprocess
queries=re.findall(r'```sql\n(.*?)```',render('report','local'),re.S)
statements=[s for block in queries for s in block.split(';') if s.strip()]
assert len(statements)==12,len(statements)
for i,s in enumerate(statements,1):
    s=s.replace(':uid','(select user_id from public.settings)').replace(':from',"DATE '2026-11-01'").replace(':to',"DATE '2026-11-30'")
    p=subprocess.run(['/usr/local/bin/docker','exec','-i','webmaster-fitdb-1','psql','-XAtq','-U','fit_report','-d','postgres','-v','ON_ERROR_STOP=1'],input='BEGIN READ ONLY;EXPLAIN '+s+';ROLLBACK;',text=True,stdout=subprocess.DEVNULL)
    if p.returncode:raise SystemExit('report query '+str(i)+' failed')
print('12/12 report queries planned, no writes')
