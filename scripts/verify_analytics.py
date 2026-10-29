#!/usr/bin/env python3
"""Private aggregate and tag-filter contracts, using isolated synthetic owners."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import uuid

import httpx

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--base-url", default="http://127.0.0.1:8920")
parser.add_argument("--keep-ui", action="store_true")
parser.add_argument("--cleanup", action="store_true")
args = parser.parse_args()
receipt = root / ".local/analytics-qa.json"
checks = []


def internal(code):
    result = subprocess.run(["docker", "compose", "exec", "-T", "api", "python", "-"], input=code, text=True,
                            capture_output=True, cwd=root, check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None


def cleanup(data):
    internal('''
import json
from sqlalchemy import select,delete
from app.db import session
from app import models as m
owners=json.loads(''' + repr(json.dumps(data["owners"])) + ''')
with session() as db:
    for item in db.scalars(select(m.Item).where(m.Item.owner_id.in_(owners))):item.deleted_at=m.now()
    for user in db.scalars(select(m.User).where(m.User.id.in_(owners))):user.password_hash='!'
    for key in db.scalars(select(m.ApiKey).where(m.ApiKey.owner_id.in_(owners))):key.revoked_at=m.now()
    for profile in db.scalars(select(m.PublicProfile).where(m.PublicProfile.owner_id.in_(owners))):profile.enabled=False
    db.execute(delete(m.Session).where(m.Session.user_id.in_(owners)))
''')


if args.cleanup:
    cleanup(json.loads(receipt.read_text())); receipt.unlink()
    print("Analytics fixtures trashed and synthetic sessions disabled.")
    raise SystemExit()


def check(value, label):
    assert value, label
    checks.append(label)
    print("PASS", label, flush=True)


def ok(response, status=200):
    assert response.status_code == status, f"Expected {status}, received {response.status_code}: {response.text[:200]}"
    return response.json()


seed = {"username":"qa-analytics-"+uuid.uuid4().hex[:10], "password":secrets.token_urlsafe(24), "key":"dc_"+secrets.token_urlsafe(32)}
data = internal('''
import json
from datetime import datetime,time,timedelta,timezone
from zoneinfo import ZoneInfo
from app.db import session
from app import models as m,services
from app.auth import digest,hash_password
from app.schemas import Parsed
d=json.loads(''' + repr(json.dumps(seed)) + ''')
today=m.now().astimezone(ZoneInfo('Asia/Shanghai')).date()
midnight=datetime.combine(today,time(),ZoneInfo('Asia/Shanghai')).astimezone(timezone.utc)
with session() as db:
    owner=m.User(username=d['username'],password_hash=hash_password(d['password'])); other=m.User(username=d['username']+'-other',password_hash=hash_password(d['password']));empty=m.User(username=d['username']+'-empty',password_hash=hash_password(d['password']))
    db.add_all([owner,other,empty]);db.flush()
    db.add(m.UserProfile(user_id=owner.id,display_name='鹅城'))
    db.add(m.ApiKey(owner_id=owner.id,name='analytics-qa',prefix=d['key'][:12],token_hash=digest(d['key']),scopes=['ingest']))
    def item(name,tags,received,kind='note',platform='note',read=False,favorite=False,deleted=False,who=owner):
        row=m.Item(owner_id=who.id,identity_key=digest(d['username']+name),title=name,tags=tags,received_at=received,kind=kind,platform=platform,read=read,favorite=favorite,notes='PRIVATE_NOTE_SENTINEL',deleted_at=m.now() if deleted else None)
        db.add(row);db.flush();services.add_revision(db,row,Parsed(markdown='## 一份参考\\n\\nPRIVATE_BODY_SENTINEL'));services.reindex(db,row)
        return row
    alpha=item('设计与 AI',['AI','设计','AI'],midnight+timedelta(minutes=30),'article','wechat',True,True)
    beta=item('研发随手记',['AI','研发'],midnight-timedelta(days=2),'note','x')
    gamma=item('旧截图',['设计','截屏'],midnight-timedelta(days=60),'image','upload',False,True)
    item('旧文档',['归档'],midnight-timedelta(days=400),'pdf','upload')
    item('回收站不计入',['TRASH_SENTINEL'],midnight,deleted=True)
    for block in range(3):
        tags=['主题'+str(n).zfill(3) for n in range(block*40+1,block*40+41)]
        if block==0:tags+=['with,comma','100%','under_score','科普 & 资料']
        item('专题资料 '+str(block+1),tags,midnight+timedelta(minutes=10))
    item('别人的资料',['PRIVATE_OTHER_SENTINEL'],midnight,who=other)
    print(json.dumps({**d,'owners':[owner.id,other.id,empty.id],'other_username':other.username,'empty_username':empty.username,'alpha':alpha.id,'beta':beta.id,'gamma':gamma.id,'today':today.isoformat(),'midnight':midnight.isoformat()}))
''')
client=httpx.Client(base_url=args.base_url,headers={"X-DataCenter-Client":"web"},timeout=60)
anon=httpx.Client(base_url=args.base_url,timeout=60)
other=httpx.Client(base_url=args.base_url,headers={"X-DataCenter-Client":"web"},timeout=60)
complete=False
try:
    ok(client.post('/api/v1/auth/login',json={'username':seed['username'],'password':seed['password']}))
    ok(other.post('/api/v1/auth/login',json={'username':data['other_username'],'password':seed['password']}))
    check(anon.get('/api/v1/analytics').status_code==401 and anon.get('/api/v1/tags').status_code==401,'Statistics and tag index remain private')
    check(anon.get('/api/v1/analytics',headers={'Authorization':'Bearer '+seed['key']}).status_code==403,'An ingest-only API key cannot read archive statistics')
    r=client.get('/api/v1/analytics',params={'days':30});report=ok(r)
    check('no-store' in r.headers['cache-control'],'Private aggregate responses are not cacheable')
    check(report['summary']=={'total':5,'unread':4,'favorites':1,'tag_count':127},'Thirty-day totals count distinct items and tags while excluding trash')
    check(sum(point['count'] for point in report['trend'])==5 and len(report['trend'])==30,'Daily trend fills missing dates with zero and agrees with the summary')
    check(next(point['count'] for point in report['trend'] if point['date']==data['today'])==4,'Activity day boundaries use Asia/Shanghai rather than UTC')
    check(sum(source['count'] for source in report['sources'])==5 and sum(kind['count'] for kind in report['kinds'])==5,'Source and type distributions reconcile with the selected period')
    text=json.dumps(report)
    check('PRIVATE_' not in text and 'TRASH_SENTINEL' not in text and 'notes' not in text,'Aggregates never serialize private prose, notes or another owner')
    check(next(tag['count'] for tag in report['tags'] if tag['name']=='AI')==2,'Repeated tags within one item count once')
    alltime=ok(client.get('/api/v1/analytics',params={'days':0}))
    check(alltime['summary']['total']==7 and alltime['summary']['tag_count']==129,'All-time statistics include older active records')
    check(alltime['granularity']=='month' and sum(point['count'] for point in alltime['trend'])==7,'Long histories use zero-filled monthly buckets without losing items')
    check(ok(client.get('/api/v1/analytics',params={'days':90}))['summary']['total']==6,'Ninety-day range includes the older screenshot')
    check(ok(client.get('/api/v1/analytics',params={'days':365}))['summary']['total']==6,'One-year range excludes the four-hundred-day document')
    check(client.get('/api/v1/analytics',params={'days':31}).status_code==422,'Unsupported time ranges are rejected')
    index=ok(client.get('/api/v1/tags',params={'limit':200}))
    check(index['total']==129 and len(index['items'])==129,'Tag index is not truncated at the old one-hundred-tag facet limit')
    check(next(tag['count'] for tag in index['items'] if tag['name']=='AI')==2,'Tag index counts distinct linked articles')
    pages=[]
    for offset in (0,100):pages+=ok(client.get('/api/v1/tags',params={'limit':100,'offset':offset,'tag_sort':'name'}))['items']
    check(len({tag['name'] for tag in pages})==129 and len(pages)==129,'Tag pagination has deterministic ordering without omissions or duplicates')
    for term,expected in [('100%','100%'),('under_','under_score'),('科普','科普 & 资料')]:
        result=ok(client.get('/api/v1/tags',params={'tag_q':term}))
        check(result['total']==1 and result['items'][0]['name']==expected,'Tag search treats text literally: '+term)
    scoped=ok(client.get('/api/v1/tags',params={'platform':'wechat'}))
    check(scoped['total']==2 and all(tag['count']==1 for tag in scoped['items']),'Tag browsing respects current source filters')
    dated=ok(client.get('/api/v1/tags',params={'date_from':data['midnight']}))
    check(dated['total']==126,'Tag browsing shares the archive date-filter contract')
    def filtered(values):return ok(client.get('/api/v1/items',params=values))
    check(filtered([('tags','AI'),('tags','设计')])['total']==1,'Multiple tags default to intersection')
    check(filtered([('tags','AI'),('tags','设计'),('tag_mode','any')])['total']==3,'Any-match tags return a deduplicated union')
    check(filtered([('tag','AI')])['total']==2,'Existing single-tag links remain compatible')
    check(filtered([('tag','AI'),('tags','设计')])['total']==1,'Legacy and repeated tags combine consistently')
    check(filtered([('tags','with,comma')])['total']==1,'A comma inside a tag is preserved as part of its name')
    check(filtered([('tags','AI'),('tags','AI')])['total']==2,'Repeating a selected tag never changes the result')
    check(client.get('/api/v1/items',params=[('tags',str(n)) for n in range(21)]).status_code==422,'Tag combinations have a bounded input size')
    check(client.get('/api/v1/items',params={'tag_mode':'unknown'}).status_code==422,'Invalid tag combination mode is rejected')
    check(ok(client.get('/api/v1/tags',params=[('tags','AI')]))['total']==129,'Selecting a tag does not hide other browse candidates')
    saved=ok(client.post('/api/v1/collections',json={'name':'联合标签测试','color':'sage','filters':{'tags':['AI','设计'],'tag_mode':'any'}}),201)
    check(filtered({'collection_id':saved['id']})['total']==3,'Saved smart views preserve multiple tags and union semantics')
    check(ok(other.get('/api/v1/analytics'))['summary']['total']==1,'Another owner sees only their own totals')
    check(ok(other.get('/api/v1/tags'))['items'][0]['name']=='PRIVATE_OTHER_SENTINEL','Another owner sees only their own tag vocabulary')
    ok(other.post('/api/v1/auth/logout'))
    ok(other.post('/api/v1/auth/login',json={'username':data['empty_username'],'password':seed['password']}))
    empty=ok(other.get('/api/v1/analytics'))
    check(empty['summary']=={'total':0,'unread':0,'favorites':0,'tag_count':0} and sum(v['count'] for v in empty['trend'])==0,'Empty archives produce real zeroes and empty chart data')
    check(ok(other.get('/api/v1/tags'))['total']==0,'Empty archives have no fabricated tags')
    if args.keep_ui:receipt.write_text(json.dumps(data,ensure_ascii=False,indent=2));os.chmod(receipt,0o600)
    complete=True
finally:
    client.close();anon.close();other.close()
    if not args.keep_ui or not complete:cleanup(data)
    (root/'.local/analytics-verification.json').write_text(json.dumps({'base_url':args.base_url,'passed':len(checks),'checks':checks},ensure_ascii=False,indent=2))
print(f'{len(checks)} checks passed.')
