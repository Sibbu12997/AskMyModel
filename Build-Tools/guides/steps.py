# The steps with real pictures (set-up, and using the box): what to click, in which order. Each number in a picture is a line of the table below it.
# The pictures: Power BI Desktop with an empty made-up report (C:\Users\Public\Ask-My-Model-Pictures), the panel's own windows
# (Build-Tools\tools\panel-pictures) and the visual's own code (tools\visual-test). pictures.py numbers and cuts them.
import base64, html, os, re
from gl import MARK, table
HERE = os.path.dirname(os.path.abspath(__file__))
# name: (picture, the part shown or None, the places of the numbers in the whole picture, how much larger it is shown)
# a place is (x, y), or "kind:name" of something on a panel picture: the picture tool writes down where everything is (name.txt beside name.png)
PICS = {
    "s-type": ("pan/run/dlg/out/46-visualtype.png", None, [(20, 95), (20, 208), (424, 345)]),
    "s-reports": ("pan/run/more/out/73-good-visual.png", (0, 0, 1180, 470), ["in Rail:Reports", "in Side:Visual for Power BI", "Button:Actions", "Button:Prepare visual"]),
    "s-teach": ("pan/run/more/out/73-good-reports.png", (0, 0, 1180, 470), ["in Rail:Reports", "Button:Update report knowledge", "row:Inventory Report"]),
    "s-ready": ("pan/run/more/out/84-prepared.png", None, [(48, 64), (253, 174)]),
    "s-address": ("pan/run/more/out/89-visualaddress.png", None, [(14, 100), (482, 100), (14, 251)]),
    "s-dev": ("powerbi/devmode.jpg", (0, 0, 1104, 884), [(22, 788), (272, 361), (910, 828)]),
    "s-menu": ("powerbi/menu.jpg", (298, 0, 732, 449), [(441, 235), (446, 301)]),
    "s-icon": ("powerbi/build.jpg", (0, 0, 433, 459), [(157, 307)]),
    "s-format": ("powerbi/fullsel.jpg", (560, 143, 1455, 530), [(650, 450), (1424, 210)]),
    "s-link": ("powerbi/link.jpg", (974, 0, 1174, 345), [(984, 204), (986, 279)], 1.7),
    "s-missing": ("vis/shots/link-missing.png", None, [(40, 690)]),
    "s-server": ("powerbi/conn.jpg", (974, 0, 1166, 402), [(984, 204), (986, 279), (986, 336)], 1.7),
    "s-publish": ("powerbi/fullsel.jpg", (880, 58, 1150, 142), [(1100, 76)], 1.6),
    "s-parts": ("powerbi/formatlist.jpg", None, [(14, y) for y in (204, 249, 294, 339, 384, 430, 475, 520, 565, 610, 655)]),
    "s-signin": ("vis/shots/signin-card.png", None, [(50, 820)]),
    # the panel's settings (page pictures: the menu on the left first, then the buttons)
    "a-home": ("pan/run/more/out/70-details.png", None, ["Button:Refresh", "LiveSwitch:Manual", "Hero:", "in Numbers:126", "row:AI service", "Button:Restart", "in ServerUse:Memory"]),
    "a-todo": ("pan/run/pages/out/14-bad-home.png", (0, 0, 1180, 480), ["Hero:", (366, 274), "in Notices:Restart"]),
    "a-ai": ("pan/run/more/out/72-good-ai-models.png", (0, 0, 1180, 470), ["in Rail:AI", "in Side:Overview", "in Side:Models and cloud", "Button:AI models", "Button:Actions", "in Side:Settings"]),
    "a-settings": ("pan/run/dlg/out/44-aisettings.png", None, [(338, 99), (338, 173), (338, 246), (338, 311), (420, 387)]),
    "a-cloud": ("pan/run/dlg/out/42-cloud.png", None, ["Button:Add", "line:Gemini", "Button:Edit", "Button:Delete", "Button:Activate", "Button:Use local AI", "Button:Test"]),
    "a-addcloud": ("pan/run/more/out/83-addcloud.png", None, [(14, 121), (14, 208), (231, 208), (14, 295), (14, 382), (320, 457)]),
    "a-models": ("pan/run/dlg/out/41-models.png", None, ["line:qwen3:4b", "Button:Download"]),
    "a-restart": ("pan/run/dlg/out/48-restart.png", None, ["ChoiceCard:AI service", "ChoiceCard:AI engine", "ChoiceCard:Internet link", "Button:Restart"]),
    "a-logs": ("pan/run/act/out/33-logs-all.png", (0, 0, 1280, 560), ["in Rail:Activity", "in Side:Logs", "Label:Log", "Label:Show", "Label:Search", "Button:Load", "Button:Save"]),
    "a-users": ("pan/run/act/out/30-users.png", (0, 0, 1280, 600), ["in Rail:Activity", "in Side:Usage", "Label:Period", "Button:Load", "Button:Save", "line:omar"]),
    "a-backup": ("pan/run/more/out/75-good-backups.png", (0, 0, 1180, 470), ["in Rail:Updates", "in Side:Backups", "Button:Back up now", "row:Last backup"]),
    "a-update": ("pan/run/more/out/75-good-updates.png", (0, 0, 1180, 470), ["in Rail:Updates", "row:Version on the server", "Button:Install update", "Button:Actions", "row:Previous version"]),
    "a-updatepw": ("pan/run/more/out/90-updatepw.png", None, [(20, 150), (326, 254)]),
    "a-way": ("pan/run/more/out/76-good-address.png", (0, 0, 1180, 470), ["in Rail:Security", "Button:Change address", "row:Web address", "row:Kind of address"]),
    "a-address": ("pan/run/dlg/out/40-address.png", None, [(492, 99), (25, 195), (25, 274), (25, 353), (14, 481), (492, 546), (321, 621)]),
    "a-keypage": ("pan/run/more/out/76-good-approval.png", (0, 0, 1180, 470), ["in Rail:Security", "in Side:Approval key", "Button:Approval key", "row:Approval key"]),
    "a-approval": ("pan/run/dlg/out/45-approval.png", None, [(492, 99), (492, 164), (487, 229), (492, 294), (472, 359)]),
    "a-server": ("pan/run/dlg/out/66-add-first.png", None, ["Drop:Your role", "Label:Name", "Label:Address", "Drop:Server type", "Label:Admin name", "Label:Allowed IP address (optional)", "Button:Copy command", "Label:Server fingerprint", "Button:Connect"]),
    "a-peoplepage": ("pan/run/more/out/74-good-people.png", (0, 0, 1180, 640), ["in Rail:People", "in Side:Active users", "in Side:Admins and viewers", "line:Tom Becker", "Button:Sign out selected", "Button:Actions"]),
    "a-people": ("pan/run/more/out/74-good-person.png", (0, 0, 1180, 600), ["in Side:Admins and viewers", "Button:Add a person", "row:helpdesk", "Button:Remove", "Button:Actions"]),
    "a-servers": ("pan/run/pages/out/16-many-versions.png", (0, 0, 1180, 560), ["in Side:All servers", "row:Production server", "row:Branch office", "Label:Its update file", "Button:Open this server"]),
    "a-bell": ("pan/run/pages/out/16-many-bell.png", None, ["Bell:", "in Sheet_:No visual", "in Sheet_:No approval password", "in Sheet_:Test server", "in Sheet_:Install an update"]),
    "a-knowledge": ("pan/run/more/out/80-knowledge.png", None, [(296, 191)]),
    # the question box, for the people who ask (the pictures are at double size: the places are those of the whole picture)
    "u-code": ("vis/shots/signin-code.png", (0, 400, 1120, 1010), [(84, 672), (84, 810), (800, 892), (366, 959)]),
    "u-signout": ("vis/shots/account-menu.png", (0, 0, 1120, 400), [(1098, 90), (700, 264)]),
    "u-ask": ("vis/shots/ready-low.png", None, [(48, 708), (1316, 747), (90, 246)]),
    "u-wait": ("vis/shots/thinking.png", None, [(718, 262), (38, 328), (928, 747)]),
    "u-understood": ("vis/shots/understood.png", (0, 220, 1440, 640), [(276, 374), (46, 486), (32, 564)]),
    "u-box": ("vis/shots/ready-low.png", None, [(806, 106), (1040, 106), (1203, 106), (1263, 106), (1323, 106), (1391, 106), (90, 246), (48, 708), (1316, 747)]),
    "u-period": ("vis/shots/period-menu.png", (0, 0, 1120, 640), [(378, 26), (128, 308), (128, 520)]),
    "u-pin": ("vis/shots/pinned.png", (0, 108, 1440, 700), [(972, 257)]),
    "u-saved": ("vis/shots/saved-menu.png", (0, 0, 1120, 620), [(884, 96), (272, 196), (272, 322)]),
    "u-answer": ("vis/shots/line-per-year.png", (0, 106, 1120, 1108), [(38, 305), (38, 364), (756, 598), (988, 912), (48, 1070), (686, 257)]),
    "u-arrows": ("vis/shots/two-directions-bad.png", (0, 200, 1280, 920), [(36, 258), (768, 583), (1148, 583)]),
    "u-list": ("vis/shots/a-list.png", (0, 200, 1440, 1260), [(1052, 474), (34, 1226)]),
    "u-drill": ("vis/shots/drill.png", (0, 146, 1440, 1312), [(40, 636), (46, 1180)]),
    "u-wrong": ("vis/shots/not-helpful.png", (0, 220, 1440, 810), [(916, 366), (40, 762)]),
    "u-nomatch": ("vis/shots/not-understood.png", (0, 0, 1440, 710), [(34, 368), (40, 554), (498, 52)]),
    "s-answer": ("vis/shots/a-kpi.png", None, [(1090, 150), (46, 318), (60, 460)]),
}
mk = lambda n: f'<span class="mk">{n}</span>'
def step(name, title, *rows, w=860, start=1, text="", head=("Where", "What you do")):
    """a numbered picture and what each number means: rows of (what, what to do)"""
    b = base64.b64encode(open(os.path.join(HERE, "img", "doc", name + ".webp"), "rb").read()).decode(); assert len(rows) == len(PICS[name][2]), (name, len(rows), len(PICS[name][2]))
    alt = html.escape(re.sub(r"<[^>]+>", "", MARK.sub(r"\2", title)), quote=True)
    return (f'<figure class="shot{" wide" if w >= 800 else ""}" style="max-width:{w}px"><img alt="{alt}" tabindex="0" role="button" src="data:image/webp;base64,{b}"><figcaption><b>{title}</b>{(" " + text) if text else ""}</figcaption></figure>\n'
        + table(["No.", *head], *[[mk(n), *r] for n, r in enumerate(rows, start)]))
