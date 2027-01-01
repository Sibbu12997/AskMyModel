# The pictures of the question box and the panel, made small (WebP) for the documentation.
#   node ..\tools\visual-test\shots.js, bash ../tools/panel-pictures/run.sh <folder>, then: python pictures.py <folder with vis and pan>
import os, re, sys
from PIL import Image, ImageDraw, ImageFont
S = sys.argv[1].replace('\\', '/').rstrip('/') + '/'   # vis/shots and pan/run
G = os.path.dirname(os.path.abspath(__file__)).replace('\\', '/') + '/'
os.makedirs(G + 'img/doc', exist_ok=True)
src = open(G + 'docs_pictures.py', encoding='utf-8').read()
want = set(re.findall(r'"((?:v|p)-[a-z0-9-]+)"', src))
P = {
    'p-home-good': 'more/out/71-good-home-tall', 'p-details': 'more/out/70-details', 'p-use': 'more/out/77-use-memory', 'p-home-all': 'more/out/77-good-details', 'p-ai-models': 'more/out/72-good-ai-models', 'p-ai-settings': 'more/out/72-good-ai-settings', 'p-visual': 'more/out/73-good-visual', 'p-access': 'more/out/74-good-person', 'p-approval': 'more/out/76-good-approval', 'p-connection': 'more/out/76-good-connection', 'p-backups': 'more/out/75-good-backups', 'p-servers': 'pages/out/16-many-versions', 'p-bell': 'pages/out/16-many-bell', 'p-find': 'more/out/79-find', 'p-menu-folded': 'more/out/78-menu-folded', 'p-ai': 'more/out/72-good-ai', 'p-reports': 'more/out/73-good-reports', 'p-people': 'more/out/74-good-people', 'p-address': 'more/out/76-good-address', 'p-updates': 'more/out/75-good-updates',
    'p-window': 'more/out/71-good-home-tall', 'p-history': 'act/out/34-history', 'p-users': 'act/out/30-users', 'p-logs': 'act/out/32-logs-problems', 'p-logs-all': 'act/out/33-logs-all',
    'p-home-notices': 'pages/out/10-linux-1home', 'p-home-bad': 'pages/out/14-bad-home', 'p-home-unreachable': 'live/out/22-unreachable', 'p-home-first': 'pages/out/00-noserver-home', 'p-home-notchecked': 'pages/out/01-notchecked-home', 'p-home-windows': 'pages/out/12-win-1home',
    'p-viewer-home': 'pages/out/13-viewer-1home', 'p-viewer-people': 'pages/out/13-viewer-access',
    'p-w-add': 'dlg/out/53-settings', 'p-w-remove': 'dlg/out/54-remove', 'p-w-addperson': 'more/out/82-addperson', 'p-w-approval': 'dlg/out/45-approval', 'p-w-signout': 'dlg/out/50-signoutall', 'p-w-models': 'dlg/out/41-models', 'p-w-aisettings': 'dlg/out/44-aisettings',
    'p-w-cloud': 'dlg/out/42-cloud', 'p-w-addcloud': 'more/out/83-addcloud', 'p-w-restart': 'dlg/out/48-restart', 'p-w-restart2': 'dlg/out/49-restartpart', 'p-w-engine': 'more/out/86-upgradeengine', 'p-w-visualtype': 'dlg/out/46-visualtype', 'p-w-visualaddress': 'dlg/out/47-visualaddress',
    'p-w-prepared': 'more/out/84-prepared', 'p-w-knowledge': 'more/out/80-knowledge', 'p-w-address': 'dlg/out/40-address', 'p-w-web': 'more/out/87-websettings', 'p-w-rollback': 'dlg/out/51-rollback', 'p-w-details': 'dlg/out/52-details',
}
# the numbers on a picture: its page explains each one (the place in the picture as it was taken)
MARKS = {
    'p-window': ['in Rail:Home', 'in Side:Production server', 'in Side:Add a server', 'TextBox:Find', 'Bell:', 'Drop:Server', (531, 68), 'LiveSwitch:Manual', 'Button:Refresh', 'Button:More'],
    'p-home-good': ['Hero:', 'Button:Actions', 'in Numbers:126', 'in ServerUse:Memory', 'group:Components', 'group:Services', 'group:Address and visual', 'group:Server resources', 'group:Ask My Model resources'],
    'p-use': ['in ServerUse:Memory', 'Label:Ask My Model', 'Label:Other', 'Label:Available', 'Label:Ask My Model breakdown'],
    'p-bell': ['in Sheet_:No visual', 'in Sheet_:No approval password', 'in Sheet_:Test server', 'in Sheet_:Install an update'],
    'p-ai-models': ['in Side:Overview', 'Button:AI models', 'Button:Actions', 'row:Saved cloud AIs', 'in Side:Settings'],
    'p-reports': ['Button:Update report knowledge', 'row:Inventory Report'],
    'p-visual': ['Button:Prepare visual', 'Button:Actions', 'row:Visual', 'row:Visual on this PC'],
    'p-people': ['line:Omar Haddad', 'Button:Sign out selected', 'Button:Actions'],
    'p-address': ['Button:Change address', 'row:Web address', 'row:Kind of address', 'in Side:Approval key', 'in Side:Connection'],
    'p-updates': ['Button:Install update', 'Button:Actions', 'row:Version on the server', 'row:Available update', 'row:Node.js', 'row:Previous version', 'in Side:Backups', 'in Side:All servers'],
    'p-users': ['Label:Period', 'Button:Load', 'line:omar', 'DayBars:', 'line:Thu'],
    'p-logs': ['Label:Log', 'Label:Show', 'Label:Search', (369, 292)],
}
def place(f, w):
    """where "kind:name" is on the picture f"""
    if not isinstance(w, str): return w
    kind, name = w.split(':', 1)
    for l in open(f[:-4] + '.txt', encoding='utf-8'):
        k, x, y, wide, high, n = l.rstrip('\n').split('\t'); x, y, high = int(x), int(y), int(high)
        if k == kind and n.startswith(name): return (12, y + 14) if k == 'in Rail' else (x - 5, y + high // 2) if k in ('in Side', 'row', 'group') else (x - 10 if x > 40 else x + 6, y + high // 2) if k == 'line' else (x - 9, y + (0 if k == 'DayBars' else high // 2) + (9 if k == 'DayBars' else 0)) if k in ('Label', 'DayBars') else (x + 3, y + 4)
    raise SystemExit(f'{f}: nothing called {w}')
def number(i, places):
    k = 4; lay = Image.new('RGBA', (i.width * k, i.height * k), (0, 0, 0, 0)); d = ImageDraw.Draw(lay); f = ImageFont.truetype('segoeuib.ttf', 15 * k)
    for n, (x, y) in enumerate(places, 1):
        x, y = max(x, 14) * k, y * k; d.ellipse([x - 13 * k, y - 13 * k, x + 13 * k, y + 13 * k], fill='#14b8a6', outline='white', width=2 * k); d.text((x, y), str(n), fill='#241a66', font=f, anchor='mm')
    return Image.alpha_composite(i.convert('RGBA'), lay.resize(i.size, Image.LANCZOS)).convert('RGB')
total = 0
for n in sorted(want):
    f = S + ('vis/shots/' + n[2:] if n[0] == 'v' else 'pan/run/' + P[n]) + '.png'
    i = Image.open(f).convert('RGB')
    if n[0] == 'v':
        i = i.resize((i.width * 3 // 4, i.height * 3 // 4), Image.LANCZOS)
    if n in ('p-ai', 'p-ai-models', 'p-ai-settings', 'p-reports', 'p-visual', 'p-address', 'p-approval', 'p-connection', 'p-updates', 'p-backups', 'p-servers', 'p-viewer-people', 'p-find'):      # the window's empty lower part
        i = i.crop((0, 0, i.width, 500))
    if n in ('p-logs', 'p-history'):
        i = i.crop((0, 0, i.width, 560))
    if n in MARKS:
        i = number(i, [place(f, w) for w in MARKS[n]])
    o = G + 'img/doc/' + n + '.webp'
    i.save(o, 'WEBP', quality=88, method=6)
    total += os.path.getsize(o)
print(len(want), 'pictures', total // 1024, 'KB')
# the numbered pictures of the set-up steps (steps.py): the part is cut out and enlarged, then the numbers are set
import steps
for n, (f, part, places, *more) in steps.PICS.items():
    if f.startswith('powerbi/'): f = os.path.relpath(G + 'img/' + f, S)     # (kept beside the guides: they are taken by hand)
    if not os.path.exists(S + f): print('kept as it was (no picture in this folder):', n); continue
    i = Image.open(S + f).convert('RGB'); k = 0.625 if f.startswith('vis/') else more[0] if more else 1     # (the question box is taken at double size)
    x0, y0, x1, y1 = part or (0, 0, i.width, i.height); i = i.crop((x0, y0, x1, y1))
    if k != 1: i = i.resize((round(i.width * k), round(i.height * k)), Image.LANCZOS)
    number(i, [((x - x0) * k, (y - y0) * k) for x, y in (place(S + f, w) for w in places)]).save(G + 'img/doc/' + n + '.webp', 'WEBP', quality=90, method=6)
# the older pictures of the set-up guides, taken again from the same run
OLD = {'home': 'pages/out/10-linux-1home', 'ai-page': 'more/out/72-good-ai-models', 'updates-page': 'more/out/75-good-updates', 'people-list': 'more/out/74-good-access', 'address': 'dlg/out/40-address', 'first-open': 'pages/out/00-noserver-home', 'people-page': 'more/out/74-good-people', 'reports-page': 'more/out/73-good-reports',
       'add-server': 'dlg/out/53-settings', 'approval-key': 'dlg/out/45-approval', 'visual-address': 'dlg/out/47-visualaddress', 'visual-type': 'dlg/out/46-visualtype'}
for n, f in OLD.items():
    i = Image.open(S + 'pan/run/' + f + '.png').convert('RGB')
    if n in ('updates-page', 'reports-page', 'ai-page', 'people-list'):
        i = i.crop((0, 0, i.width, 500))
    i.save(G + 'img/' + n + '.png', optimize=True)
