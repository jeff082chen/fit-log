#!/bin/bash
set -euo pipefail
umask 077
src=$(cd "$(dirname "$0")/../../.." && pwd -P)
test -d "$src/daily-vocab/js" && test -d "$src/fit-log/node_modules" || exit 2
mkdir "$1"; cd "$1"
export PATH=/opt/homebrew/opt/node/bin:$PATH
home=$PWD

mkdir -p web/daily-vocab web/fit-log build
if [[ -n ${2:-} ]]; then cp "$2" web/daily-vocab/supabase.js; fi
(cd "$src/daily-vocab"; cp -R assets js research *.css *.html *.png *.svg *.js manifest.webmanifest "$home/web/daily-vocab/")
(cd "$src/fit-log"; cp -R index.html src docs public vite.config.ts tsconfig.json package.json "$home/build/"; ln -sfn "$PWD/node_modules" "$home/build/node_modules")
test -s web/daily-vocab/supabase.js || curl -fsSL https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js -o web/daily-vocab/supabase.js
python3 - <<'PY'
import pathlib,re
for path,port in [('web/daily-vocab/js/config.js',8081),('build/src/data/supabase.ts',8082)]:
    p=pathlib.Path(path);s=p.read_text()
    for name,value in [('URL',f'http://127.0.0.1:{port}'),('KEY','sb_publishable_webmaster_local')]:
        s,n=re.subn(r"((?:SB|SUPABASE)_"+name+r" = ')[^']+'",r"\g<1>"+value+"'",s);assert n==1
    p.write_text(s.replace(f"'http://127.0.0.1:{port}'",'window.location.origin'))
d=pathlib.Path('web/daily-vocab')
sw=d/'sw.js'
sw.write_text(sw.read_text().replace("const VERSION = 'vocab-","const VERSION = 'vocab-tailnet-"))
for p in [*d.glob('*.html'),d/'sw.js']:
    p.write_text(p.read_text().replace('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js','/daily-vocab/supabase.js'))
PY
(cd build; npm run build -- --emptyOutDir --outDir "$home/web/fit-log")
# Independent family PWA, including a separate start URL, cache scope and asset base.
# Mutate only the temporary build tree after finishing the primary build.
python3 - <<'PY'
import json, pathlib
root=pathlib.Path('build')
html=root/'index.html'
html.write_text(html.read_text().replace('Fit Log','Fit Log 家人版'))
manifest=root/'public/manifest.webmanifest'
data=json.loads(manifest.read_text())
data.update(name='Fit Log 家人版',short_name='Fit Log 家人',id='/family/',start_url='/family/',scope='/family/')
manifest.write_text(json.dumps(data,ensure_ascii=False))
PY
(cd build; npm run build -- --base /family/ --emptyOutDir --outDir "$home/web/family")
test -s web/family/sw.js && test -s web/family/index.html || exit 1
if grep -rlE 'https://[a-z0-9]{20}\.supabase\.co' web; then exit 1; fi
test -s web/fit-log/index.html && test -s web/daily-vocab/index.html
