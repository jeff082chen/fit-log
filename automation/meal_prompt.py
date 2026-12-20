"""Explicitly regenerate the concise cross-platform clipboard prompt."""
from pathlib import Path
import sys
root=Path(__file__).resolve().parents[1]
s=(root/'.claude/skills/fit-log-food/SKILL.md').read_text()
sections={part.splitlines()[0]:part.partition('\n')[2].strip() for part in s.split('\n## ')[1:]}
prompt='請處理這次實際餐點。App 所選日期為 {date}（台灣時間），明確指定日期優先。只使用目前已授權的本人 Fit Log 介面，沒有授權不得換庫。\n\n'
prompt+='\n\n'.join(sections[k] for k in ['先判斷是否要入帳','記錄流程','新增失敗','入帳成功後回覆'])+'\n'
path=root/'src/domain/meal-prompt.txt'
if '--write' in sys.argv:path.write_text(prompt)
if path.read_text()!=prompt:raise SystemExit('stale meal-prompt.txt: run python3 automation/meal_prompt.py --write')
