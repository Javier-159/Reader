"""Update the asset manifest after reviewed changes. Excludes user data, secrets and tests."""
from pathlib import Path
import hashlib, json, re, base64, gzip, sys
base=Path(__file__).resolve().parent
folder=base/'docs' if (base/'docs').is_dir() else base/'web'
assets=('index.html','reader.html','fonts.bin','export.b64','mathjax.js','mathlive.js','assistant.js','tasks.css','inbox.css','anchors.js','queue.js','tasks.js','backup.js','ipa-data.js','math-bold-italic.woff','math-bold.woff','math-italic.woff','math-regular.woff','pdf-data.js','rhyme-data.js','provider.js','shelf-recovery.js')
assert set(p.name for p in folder.iterdir()) == set(assets)|{'reader-sw.js','.nojekyll'}, 'Review extra files before release'
for src in [(folder/'index.html').read_text(encoding='utf8'),gzip.decompress(base64.b64decode((folder/'export.b64').read_bytes())).decode()]:
    for name in ('reader-data-snapshot','reader-direct-space'):
        tag=re.search('<script id="'+name+'"[^>]*>(.*?)</script>',src,re.S)
        assert tag and tag[1].strip()=='null', 'Embedded data in '+name
hashes={key:hashlib.sha256((folder/key).read_bytes()).hexdigest() for key in assets}
worker=folder/'reader-sw.js'
old=worker.read_text(encoding='utf8')
new=re.sub(r'^const hash=.*?;$','const hash='+json.dumps(hashes)+';',old,count=1,flags=re.M)
if '--check' in sys.argv:
    assert new==old,'Asset manifest is out of date'
else:
    worker.write_text(new,encoding='utf8',newline='\n')
print('Static assets verified:',len(hashes))
