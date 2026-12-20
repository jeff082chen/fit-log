import unittest, os, uuid
from datetime import date,timedelta
import psycopg
class Token(unittest.TestCase):
 def test_sleep_placeholder(self):
    import garmin as g
    d='2026-12-17'
    self.assertEqual(g.rows({'data':[]},[{'calendarDate':None,'sleepWindowConfirmed':False,'sleepTimeSeconds':0}],{'hrvSummaries':[]},'12',d,d),[])
    with self.assertRaises(ValueError):g.rows({'data':[]},[{'calendarDate':None,'sleepWindowConfirmed':True,'sleepTimeSeconds':123}],{'hrvSummaries':[]},'12',d,d)
 def test_plain_token(self):
    import garmin as g
    from unittest.mock import patch
    with patch.object(g.http.client,'HTTPSConnection') as factory:
        c=factory.return_value; r=c.getresponse.return_value
        r.status=200; r.read.return_value=b'example.token.test\n'
        self.assertEqual(g.request('/token','ApiKey test','POST'),'example.token.test')
        self.assertEqual(c.request.call_args.kwargs['headers']['Accept'],'*/*')

class Integration(unittest.TestCase):
 def test_sync(self):
    self.assertTrue(os.path.isfile('garmin.py'), 'missing Garmin adapter')
    import garmin as g
    today=g.today(); d=str(today-timedelta(days=1)); uid=uuid.uuid4()
    raw={'data':[{'calendarDate':d,'userProfilePk':12,'includesWellnessData':True,'wellnessChronology':{'totalDurationInMillis':86400000},'movement':{'steps':{'value':0}},'device':'discard'}]}
    sleep=[{'calendarDate':d,'userProfilePK':12,'sleepWindowConfirmed':True,'sleepTimeSeconds':26000}]
    hrv={'userProfilePk':12,'hrvSummaries':[{'calendarDate':d,'lastNightAvg':55,'weeklyAvg':56}]}
    def fetch(a,b):return (raw,sleep,hrv) if b is None or b==d else ({"data":[]},[],{"hrvSummaries":[]})
    self.assertEqual(g.rows(*fetch(None,None),'12',d,d),[dict(date=d,duration_ms=86400000,steps=0,sleep_s=26000,hrv_ms=55,hrv_7d_ms=56)])
    with self.assertRaises(ValueError):g.rows(*fetch(None,None),'13',d,d)
    with psycopg.connect(dbname='ftest') as c:
        c.execute('insert into auth.users(id) values (%s)',(uid,))
        c.execute('insert into public.settings(user_id) values (%s)',(uid,))
        for _ in range(2):g.sync(c,uid,'12',fetch,True)
        self.assertEqual(c.execute('select steps,sleep_s,hrv_ms from garmin.daily where user_id=%s',(uid,)).fetchall(),[(0,26000,55)])
        c.rollback()
