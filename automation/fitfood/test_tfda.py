from pathlib import Path
assert Path(__file__).with_name('tfda.py').exists(), 'missing TFDA lookup'
from tfda import lookup
rows=lookup('白飯'); assert rows and rows[0]['name']=='白飯'
assert rows[0]['per100g']['熱量 (kcal)']>0
assert not lookup('找不到的樣品987654321')
print('TFDA PASS',rows[0]['id'],len(rows[0]['per100g']))
