# Ask My Model documentation: the complete reference, read from the program (29 Dec 2026). Names, standard values and limits come from config.js,
# the kit's example settings, askmymodel-admin and the visual's capabilities.json. Only the explanations are written here, and the build stops
# when the program has something that is not explained.
import glob, json, os, re, steps
from gl import p, h3, ul, ol, table, note, cmd, LX, WIN, PC, esc
from docsite import tabs, article as A
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, "..", "..")
rd = lambda f: open(os.path.join(ROOT, *f.split("/")), encoding="utf-8").read()
CFG = rd("Service/Source/src/config/config.js"); ENVF = rd("Server-Kit/Source/env.server.example"); ADM = rd("Server-Kit/Source/askmymodel-admin")
code = lambda t: f"<code>{esc(str(t))}</code>"

# ---- settings
SET = {
 "Address and sign-in": {
  "ASKMYMODEL_PUBLIC_URL": "The [[address|web address]] of this server. The panel sets it",
  "ASKMYMODEL_SERVICE_CLIENT_ID": "The Application (client) ID from [[entra|Microsoft Entra]]. Without it the service doesn't start",
  "ASKMYMODEL_SERVICE_TENANT_ID": "The Directory (tenant) ID. Only accounts of this organisation can sign in",
  "ASKMYMODEL_SERVICE_REPORT_MODELS": "Which model belongs to which report, for people who come by [[report-access/at-tellserver|a share or an app]]. A new installation has none",
  "ASKMYMODEL_SERVICE_ALLOWED_REPORTS": "Reports whose model a separate server account may look up for such people. Not needed when the line above names the report. The data is still read only as the person who asks",
  "ASKMYMODEL_SERVICE_TRUSTED_PROXY": "How the service learns a person's network address: <code>cloudflare</code>, <code>forwarded</code> (your own web server) or <code>none</code>. The panel sets it with the address",
  "ASKMYMODEL_SERVICE_ALLOWED_ORIGINS": "Web pages that may read answers in a browser. Empty: Power BI's own addresses",
  "ASKMYMODEL_SERVICE_SESSION_BINDING": "A sign-in works only in the browser that made it (<code>agent</code>), also only from the same network address (<code>ip+agent</code>), or anywhere (<code>off</code>: don't)",
  "ASKMYMODEL_SERVICE_SIGN_IN_CODE_MINUTES": "How long a sign-in code can be typed",
  "ASKMYMODEL_SESSION_MAX_HOURS": "After this time everybody signs in again",
  "ASKMYMODEL_KEEP_SIGNINS": "Keep people signed in over a restart. Only on a Windows server, where the sign-ins are kept encrypted. An update or <b>Roll back</b> still signs everyone out",
  "ASKMYMODEL_SERVICE_PER_USER_SIGN_IN": "Always on. <code>false</code> stops the start: every question runs as the person who asks"},
 "How much at once": {
  "ASKMYMODEL_SERVICE_REQUESTS_PER_MINUTE": "Questions one person may ask in a minute",
  "ASKMYMODEL_SERVICE_QUESTIONS_AT_ONCE": "Questions one person may have running",
  "ASKMYMODEL_AI_QUEUE": "Questions for the local AI taken at once. The next person is told that it is busy",
  "ASKMYMODEL_CHAT_IDLE_MINUTES": "How long a chat is remembered without a question",
  "ASKMYMODEL_PLAN_CACHE": "How many understood questions are remembered (the plan, never the numbers)",
  "ASKMYMODEL_MAX_ROWS": "Rows read from Power BI for one answer", "ASKMYMODEL_LIST_ROWS": "Rows shown under an answer at first"},
 "Longest times": {
  "ASKMYMODEL_REQUEST_BUDGET_MS": "The whole answer. Keep it under 100,000 with a Cloudflare address: Cloudflare stops there",
  "ASKMYMODEL_PLANNER_TIMEOUT_MS": "The AI, for understanding one question. The panel sets it: [[ai-settings/at-four|Response time limit]]",
  "ASKMYMODEL_REPAIR_TIMEOUT_MS": "The AI's second try", "ASKMYMODEL_DAX_TIMEOUT_MS": "One query in Power BI", "ASKMYMODEL_PBI_API_TIMEOUT_MS": "Other calls to Power BI",
  "ASKMYMODEL_METADATA_TIMEOUT_MS": "Reading the names and figures of a report's model", "ASKMYMODEL_WARMUP_TIMEOUT_MS": "Loading the AI model after a start", "ASKMYMODEL_MODEL_CHECK_MS": "With Power BI Desktop only: how often the service looks whether the model has changed. On a server it is every 5 minutes"},
 "Local AI": {
  "ASKMYMODEL_OLLAMA_MODEL": "The reading model. [[ai-settings/at-localmodel|Change it in the panel]]",
  "ASKMYMODEL_EMBED_MODEL": "The [[embedding|search by meaning]]. Empty or <code>off</code>: words only",
  "ASKMYMODEL_OLLAMA_URL": "Where the AI engine answers. Only on the server itself", "ASKMYMODEL_KEEP_ALIVE": "How long the model stays loaded after a question. The panel sets it",
  "ASKMYMODEL_KEEP_WARM_MIN": "Every so many minutes the model is touched, so that it stays in memory. 0: off", "ASKMYMODEL_NUM_CTX": "Room for one question, in tokens. Change it only with your support contact: every change loads the model again",
  "ASKMYMODEL_PLAN_MAX_TOKENS": "The longest reply of the AI, in tokens", "ASKMYMODEL_PLAN_SCHEMA": "How strictly the AI's reply is formed. <code>repair</code>: free at first, only names from the short list at the second try",
  "ASKMYMODEL_PLANNER_CONTEXT": "What the AI is shown: the [[searching|short list]], or the whole report (<code>catalog</code>, the old way)"},
 "Cloud AI (the panel writes these)": {
  "ASKMYMODEL_AI_ENGINE": "<code>local</code> or <code>api</code>: who reads the questions. [[ai-settings/at-cloudai|Change it in the panel]]", "ASKMYMODEL_AI_PROVIDER": "The provider", "ASKMYMODEL_AI_MODEL": "The provider's model, written exactly as they write it",
  "ASKMYMODEL_AI_BASE_URL": "The provider's address. Empty: the usual one. Only https", "ASKMYMODEL_AI_API_KEY": "<b>Secret.</b> The provider's key. The panel sets it and never shows it again",
  "ASKMYMODEL_AI_KEY_FOR": "For which provider and address the key was saved. It is never sent to another one", "ASKMYMODEL_AI_API_TIMEOUT_MS": "After this time the local AI reads the question instead", "ASKMYMODEL_AI_API_QUEUE": "Questions for the cloud AI at once"},
 "Answers": {
  "ASKMYMODEL_HIDDEN_FIELDS": "Fields that the report's author hid: <code>use</code> them like the pages do, or <code>hide</code>", "ASKMYMODEL_NUMBER_LOCALE": "How numbers are written",
  "ASKMYMODEL_PRIMARY_MEASURE": "The report's main figure, for the last date with data. Empty: worked out for each report"},
 "Folders, log and keys": {
  "ASKMYMODEL_MODE": "<code>service</code> on a server", "ASKMYMODEL_PORT": "The service's own port, on 127.0.0.1 only", "ASKMYMODEL_SERVICE_MODELS_DIR": "Report knowledge. On Windows: <code>C:\\AskMyModel-Server\\models</code>", "ASKMYMODEL_MODELS_DIR": "The same, on a PC with Power BI Desktop",
  "ASKMYMODEL_METADATA_FILE": "A saved model, used only to load the AI after a start", "ASKMYMODEL_LOG_DIR": "Logs and usage counts. On Windows: <code>C:\\AskMyModel-Server\\logs\\bridge-app</code>", "ASKMYMODEL_LOG_CONTENT": "Leave it. <code>full</code> writes questions into the log",
  "ASKMYMODEL_LOG_MAX_MB": "Size of one log file", "ASKMYMODEL_LOG_KEEP": "Log files kept", "ASKMYMODEL_DEBUG": "More lines in the log. Only for a search for a fault",
  "ASKMYMODEL_SERVICE_ACCESS_KEY": "<b>Secret.</b> The server makes it. The panel uses it through its SSH connection", "ASKMYMODEL_SERVICE_VIEW_KEY": "<b>Secret.</b> The same for viewers: it only opens pages that show",
  "ASKMYMODEL_SERVICE_TEST_REPORT_LINK": "A report that <code>check-service.js</code> looks up", "ASKMYMODEL_PEER_BRIDGE_DIR": "A second service folder whose thumbs up and down the feedback report reads, too"},
 "Microsoft's addresses (only for a national cloud)": {"ASKMYMODEL_PBI_API_URL": "Power BI", "ASKMYMODEL_PBI_RESOURCE": "What the sign-in is for", "ASKMYMODEL_AUTH_HOST": "Microsoft's sign-in"},
 "Only with Power BI Desktop on a PC": {"ASKMYMODEL_AS_PORT": "A fixed port of Power BI Desktop", "ASKMYMODEL_AUTO_MODEL": "Find the open report by itself", "ASKMYMODEL_ADOMD_DLL": "Where Microsoft's data library is", "ASKMYMODEL_LEARN_FROM_RATINGS": "Learn from a thumbs up. Never on a server"}}
RETIRED = dict(re.findall(r'^  (ASKMYMODEL_\w+): "([^"]+)"', CFG[CFG.index("const RETIRED = {"):CFG.index("const notices")], re.M))
def _std(n):
    """What a new server has: the kit's line, else the program's own value; and what is allowed."""
    m = re.search(rf"^{n}=(.*)$", ENVF, re.M); lim = std = ""
    c = re.search(rf'(int|text|choice|bool|url|port|list|dirPath)\("{n}"(?:, ([^\n]*))?', CFG)
    if c:
        kind, rest = c.group(1), c.group(2) or ""; a = re.match(r'(?:SERVICE \? )?("[^"]*"|true|false|null|\d+)(?: : "[^"]*")?(?:, (24 \* 60|\d+), (24 \* 60|\d+))?', rest); std = (a.group(1).strip('"') if a else "")
        if kind == "int" and a and a.group(2): f = lambda x: f"{eval(x):,}"; lim = f"{f(a.group(2))} to {f(a.group(3))}"; std = f"{int(std):,}"
        if kind == "choice": lim = ", ".join(re.findall(r'"([^"]+)"', rest[rest.index("["):rest.index("]")]))
        if kind == "bool": std = {"true": "on", "false": "off"}.get(std, std); lim = "on, off"
    if m: std = m.group(1).strip(); std = f"{int(std):,}" if std.isdigit() and n != "ASKMYMODEL_PORT" else std
    fix = {"ASKMYMODEL_SERVICE_REPORT_MODELS": "empty", "ASKMYMODEL_SERVICE_ACCESS_KEY": "made by the server", "ASKMYMODEL_SERVICE_VIEW_KEY": "made by the server", "ASKMYMODEL_AI_API_KEY": "empty", "ASKMYMODEL_SERVICE_PER_USER_SIGN_IN": "on", "ASKMYMODEL_HIDDEN_FIELDS": "use", "ASKMYMODEL_PORT": "3220", "ASKMYMODEL_METADATA_FILE": "in <code>data</code>", "ASKMYMODEL_MODE": "service", "ASKMYMODEL_PEER_BRIDGE_DIR": "empty"}
    return fix.get(n) or (code(std) if std and std != "null" else "empty"), "use, hide" if n == "ASKMYMODEL_HIDDEN_FIELDS" else lim
import docsite; docsite.SETTINGS.update(n for g in SET.values() for n in g)
def settings():
    known = {k for g in SET.values() for k in g} | set(RETIRED); have = set(re.findall(r"\b(ASKMYMODEL_[A-Z_]+)\b", CFG)) - {"ASKMYMODEL_SERVICE_", "ASKMYMODEL_ENV_FILE", "ASKMYMODEL_"}
    assert have <= known, ("settings that are not explained (docs_ref.py):", have - known); assert known <= have, ("settings that the program no longer has:", known - have)
    body = "".join(h3(g) + table(["Setting", "Standard", "Allowed", "What it does"], *[[f'<span id="set-{n}">{code(n)}</span>', *_std(n), t] for n, t in d.items()]) for g, d in SET.items())
    return A("all-settings", "Every setting", f"All {len(known) - len(RETIRED) + 1} settings of the AI service, with the value a new server has and what is allowed.",
        p("You need very few of these: the everyday ones are under [[ref-settings|Settings]], and most of those have a button in the panel. This page is for the day when IT or a developer asks what a line means. The names, values and limits are read from the program. One more line may stand there: <code>ASKMYMODEL_AI_PROFILE</code>, the saved cloud AI in use. The server writes it; leave it.") +
        note("Change one line at a time, restart the AI service, and look at Home. With a wrong value the service doesn't start, and the log names the setting.", "warn") + body +
        h3("The server's clock") + table(["Setting", "Standard", "Allowed", "What it does"], ["<code>TZ</code>", "the server's own", "a name such as <code>Asia/Riyadh</code>", "The [[server-zone|time zone]] for <i>today</i>"]) +
        h3("No longer used") + p("An old settings file may still have these. They do nothing, and the log says so. You can delete the lines.") + table(["Setting", "Why"], *[[code(k), v[0].upper() + v[1:]] for k, v in RETIRED.items()]), "env configuration variables all complete options timeouts limits")

# ---- what went wrong, by its name in the log
NOTHING = "(nothing: the local AI answers)"
FAIL = {
 "Sign-in and rights": {
  "sign_in": ("Please sign in ..., or: Your sign-in has expired", "Not signed in, or 12 hours without an open report or a question, or 24 hours in all", "Sign in again"),
  "sign_in_setup": ("Microsoft sign-in could not start", "The two IDs are missing or wrong, <b>Allow public client flows</b> is off, or the server can't reach Microsoft", "[[entra|Check the app]], then the server's way to the internet"),
  "no_access": ("Your account can't query this report's data", "The person has no Build permission on the model", "[[report-access/at-build|Give the Build permission]]"),
  "report_access_denied": ("Your account can't open the report ..., or: can't read this report's semantic model", "No access to the report or its model; or they come by a share or an app, and the server doesn't know the report", "[[some-people|Only some people get no answer]]")},
 "The report": {
  "report_link_missing": ("This visual has no Report link yet", "The field is empty", "[[visual-connect/at-reportlink|Paste the report's address]]"),
  "report_link_invalid": ("The Report link isn't a Power BI report address", "Another address was pasted, for example of a dashboard", "Copy it from the browser, with the report open"),
  "model_not_found": ("The report ... has no supported semantic model", "A paginated report, or its model was deleted", "Use the address of a normal Power BI report"),
  "structure_unavailable": ("Power BI doesn't return the list of tables and measures, or: This report is still being opened", "Power BI refuses the list to viewers and the server has no saved knowledge of this model. Or Power BI is slow just now", "[[teach|Teach the AI the report]]. When it is still being opened: ask again in a minute")},
 "The question": {
  "unknown_figure": ("No figure called ... was found in this report", "The report has no such figure, or it doesn't know the word", "Choose a suggestion, or add the word to the [[teach/at-glossary|glossary]]"),
  "figure_not_by_list": ("... can't be shown by ... in this report", "The list has no connection with the figure in the model. Or a name stands in more than one list", "Split by one of the lists it offers; say which list the name is in"),
  "figure_not_by_date": ("... can't be split by date in this report", "The figure's date is stored as text, so it has no connection with the calendar", "The model needs a real date column"),
  "figures_not_related": ("... come from different parts of this report's model", "No list splits both figures", "Ask for them one after the other"),
  "no_target": ("This report has no target ...", "There is no target figure, or none in that unit", "Ask without a target"),
  "invalid_plan": ("No matching figure was found in this report", "The AI's plan failed our checks twice", "Name the figure and the list: <i>sales by route</i>"),
  "prompt_too_large": ("That question is too long for me to read reliably, or: The question couldn't be read reliably", "Too many words", "Ask in fewer words"),
  "private": ("Personal contact details ... are not available", "It asked for phone numbers, e-mails or the like", "Nothing: that is on purpose"),
  "hidden_field": ("That can't be shown from this report", "The field is hidden, and this server is set not to use hidden fields", "Setting <code>ASKMYMODEL_HIDDEN_FIELDS</code>"),
  "bad_request": ("That suggestion can't be used any more", "An old button, or a call that didn't come from our visual", "Ask the question again")},
 "Too much, or too slow": {
  "busy": ("Too many questions ..., or: Your earlier questions are still being answered", "A limit for one person or one network was reached", "Wait a moment"),
  "powerbi_busy": ("Power BI limits how many questions one person can ask per minute", "Microsoft's own limit", "Wait a minute"),
  "dax_timeout": ("The query exceeded the time limit and was stopped", "The query is heavy, or the capacity is busy", "A shorter period. When it happens often, the model needs work"),
  "dax_too_heavy": ("The query exceeded the time limit and was stopped", "Only on a PC with Power BI Desktop", "A shorter period"),
  "ollama_busy": ("The AI is busy with other questions", "More questions than <b>Queue limit</b>", "[[slow|Answers are slow]]"),
  "ollama_timeout": ("The AI response timed out", "Too slow a server, or too many at once", "[[slow|Answers are slow]]"),
  "cancelled": ("(nothing: the person stopped it)", "Stop was clicked, or the page was closed", "Nothing")},
 "The local AI": {
  "ollama_unavailable": ("The AI on the Ask My Model server isn't responding right now", "The AI engine is not running", "Panel: the recommended actions on Home have the button"),
  "ollama_error": ("The AI on the Ask My Model server isn't responding right now", "The model is missing or damaged", "Panel: <b>AI &gt; Models and cloud &gt; AI models...</b>"),
  "prompt_truncated": ("The question couldn't be read reliably, or: That question is too long for me to read reliably", "The setting <code>ASKMYMODEL_NUM_CTX</code> was made too small", "Put it back to 4096")},
 "The cloud AI (the local AI then reads the question)": {
  "api_not_set": (NOTHING, "Provider, model or key is missing", "[[ai-settings/at-cloudai|Local or cloud AI...]]"),
  "api_unavailable": (NOTHING, "The provider or the internet is down", "It is tried again by itself"),
  "api_timeout": (NOTHING, "The provider is slow", "The same. Often: another model or provider"),
  "api_bad_reply": (NOTHING, "This model doesn't fit the task", "Choose another model"),
  "api_unauthorized": (NOTHING, "The provider refused the key: wrong, ended or without rights", "Save a new key: [[ai-settings/at-cloudai|Local or cloud AI...]]"),
  "api_rate_limited": (NOTHING, "The provider's limit was reached", "It is tried again by itself. Often: a paid plan, or another provider"),
  "api_model_not_found": (NOTHING, "The provider has no model of that name", "Correct the name"),
  "api_rejected": (NOTHING, "The provider refused the call for another reason", "Another model or provider")},
 "Power BI and safety": {
  "powerbi_unavailable": ("The published report is not reachable", "Microsoft's service or the way to it", "Try again. For long: Microsoft's service status"),
  "model_query_error": ("Power BI couldn't work this question out", "A formula in the model fails for this split", "Try the same split in the report. Send the log to your support contact"),
  "runner_failed": ("An error occurred on the Ask My Model server", "Power BI couldn\'t answer, or its reply couldn\'t be read", "Try again. For long: Microsoft\'s service status"),
  "unsafe_query": ("The query was blocked because it was not a read-only query", "The query was not a plain read", "Send the log to your support contact: this should not happen"),
  "name_check_failed": ("The name in your question couldn't be verified against the report's data", "Power BI didn't answer the look-up, so the service gave no number for everyone instead", "Try again"),
  "unexpected": ("An error occurred on the Ask My Model server", "A fault in the program", "Send the log to your support contact")}}
def failures():
    src = "".join(open(f, encoding="utf-8").read() for f in [os.path.join(ROOT, "Service", "Source", "server.js"), *glob.glob(os.path.join(ROOT, "Service", "Source", "src", "**", "*.js"), recursive=True)])
    have = set(re.findall(r'BridgeError\(\s*"(\w+)"', src)) | {"busy", "bad_request"} | set(re.findall(r'"(api_\w+)"', open(os.path.join(ROOT, "Service", "Source", "src", "planner", "cloud-ai.js"), encoding="utf-8").read())) | set(re.findall(r'(?:kind: |e\.kind \|\| )"(name_check_failed|unexpected)"', src)); known = {k for g in FAIL.values() for k in g}; assert have <= known, ("kinds of failure that are not explained (docs_ref.py):", have - known); assert known <= have, known - have
    # what the person reads must stand in the program word for word (the parts between "..." and ", or: ")
    plain = re.sub(r'\$\{CONFIG\.service \? "([^"]*)" : "[^"]*"\}', r"\1", src).replace('\\"', '"').replace("\\'", "'"); gone = [(k, x) for g in FAIL.values() for k, v in g.items() if not v[0].startswith("(") for x in re.split(r"\s*\.\.\.,?(?: or:)?\s*|, or: ", v[0]) if len(x.strip(" ,")) > 7 and x.strip(" ,") not in plain]; assert not gone, ("texts people no longer see (docs_ref.py, FAIL):", gone)
    return A("failures", "Every failure, by its name", f"All {len(known)} kinds of failure: what the person sees, why, and what helps.",
        p("In the log, the line <code>request_failed</code> holds the name after <code>kind=</code>. Find it here. For the pictures of what people see: [[messages|Messages in the question box]]. A cloud AI that fails is in the line <code>ai_api_failed</code> instead: nobody notices, because the local AI answers.") + cmd(LX, "sudo askmymodel-admin logs bridge 1000 | grep -E 'request_failed|ai_api_failed'") + cmd(WIN, "C:\\AskMyModel-Server\\kit\\askmymodel-admin.cmd logs bridge 1000 | Select-String request_failed, ai_api_failed") +
        "".join(h3(g) + table(["Name", "The person sees", "Why", "What helps"], *[[code(k), *v] for k, v in d.items()]) for g, d in FAIL.items()) + note("Not every one is a fault. Many say honestly that the report can't answer: that is better than a wrong number.", "note"), "error codes kind request_failed log errors list")

# ---- the server's actions, all of them
ACT = {
 "Look": {"status": "Services, versions, memory, disk, the AI", "logs": "<code>bridge|ollama|tunnel [lines]</code>: the last lines, at most 1,000", "models": "The AI models on the server, and which are approved", "tunnel-address": "The temporary address now in use"},
 "Everyday": {"restart": "<code>bridge|ollama|tunnel</code>: restarts one service", "backup": "Back up now", "rollback": "Go back to the version before"},
 "Address": {"use-temporary-address": "Switch to a temporary Cloudflare address", "set-fixed-address": "Keep a fixed address and its tunnel token. Nothing switches yet. Signed", "use-fixed-address": "Switch to it, after a check", "use-web-address": "Switch to an address on your own web server, after a check", "web-settings": "<code>&lt;address&gt; [apache|nginx]</code>: the settings for that web server. On Windows only <code>&lt;address&gt;</code>: it is always IIS", "use-tunnel-address": "Take the temporary tunnel's new address after a restart", "set-public-url": "Write an address into the settings. The panel doesn't offer it: the three switches above check the address first"},
 "AI": {"set-model": "Use an approved model. The one before comes back if the service doesn't answer", "remove-model": "Delete a model that isn't in use", "ai-settings": "<code>wait|ready|together|queue</code>: the four [[ai-settings/at-four|AI settings]]", "ai-engine": "<code>local|api</code>: who reads the questions", "ai-profiles": "The saved cloud AIs, without their keys", "ai-profile-add": "Save one. The key comes in unseen, never as a part of the command", "ai-profile-edit": "Change one", "ai-profile-delete": "Delete one", "ai-profile-use": "Use one, after a test question", "ai-provider": "The older way to set provider and model", "ai-key": "<code>set|clear</code>: the older way for the key", "ai-test": "One tiny question to the cloud AI"},
 "Updates": {"receive-kit": "Take in a new kit", "receive-sig": "Take in its signature", "update": "<code>&lt;checksum&gt;</code>: install it, only with a valid signature", "trust-kit-key": "Trust the first approval key. Only while the server trusts none", "upgrade-ollama": "The AI engine at the tested version", "upgrade-node": "The newest Node.js of the approved line, with a way back. Linux only: on Windows a new kit brings it"},
 "People (signed)": {"access-list": "Who may use the panel, and how", "access-add": "Add a person. Only with an admin's signed request, made for this server in the last 15 minutes", "access-remove": "Remove a person. Signed, too. The last admin can't be removed", "access-rebuild": "Write the accounts again from the people list. Used by updates and by a restore"},
 "Reports and keys": {"receive-definition": "Take in a report's new knowledge", "visual-mode": "<code>stamped|address</code>: which visual your reports use", "admin-key": "The key for the panel's own requests. For the panel only", "view-key": "The same for a viewer's panel: it only opens pages that show"}}
def actions():
    body = ADM[ADM.index('\ncase "$ACTION" in') if '\ncase "$ACTION" in' in ADM else ADM.index("\n  status)"):]; have = set(re.findall(r"^  ([a-z][a-z-]+)\)$|^  ([a-z][a-z-]+)\)(?= )", body, re.M)); have = {a or b for a, b in have} - {"help"}; known = {k for g in ACT.values() for k in g}; assert have <= known, ("server actions that are not explained (docs_ref.py):", have - known); assert known <= have, ("actions the server no longer has:", known - have)
    return (p("At the server write <code>sudo askmymodel-admin</code> before the action (Linux), or <code>C:\\AskMyModel-Server\\kit\\askmymodel-admin.cmd</code> (Windows). The panel uses the same actions through SSH.") +
        "".join(h3(g) + table(["Action", "What it does"], *[[code(k), v] for k, v in d.items()]) for g, d in ACT.items()) +
        ul("A <b>viewer</b> may use only <code>status</code>, <code>models</code>, <code>logs</code> (of the AI service and the AI engine), <code>tunnel-address</code>, <code>view-key</code> and <code>ai-profiles</code>. The server refuses the others, whatever the panel sends.", "<b>Restoring a backup</b> is not among these: a [[restore|restore]] works only at the server itself, never from a panel.", "Signing people out, downloading a model and reading who used the AI go through the AI service instead: [[api|The service's web addresses]].", "Every change and every refusal is written down with who, what, when and how it ended; actions that only show something are not: <code>/var/log/ask-my-model/admin-actions.log</code> on Linux, <code>secure</code> on Windows, and <b>Activity &gt; Change history</b> in the panel."))

# ---- the visual's Format settings
KNOW = {"Report link": "The one setting the box can't work without: [[visual-connect|Connect it to its report]]", "Connection": "The server's address (only in the visual where you type it) and the Report link. Without them the box can't answer: [[visual-connect|Connect it to its report]]",
        "Style": "The look of the whole box", "Header": "The bar at the top: title, buttons, the light that says it is connected", "Answers": "How answers look, and which buttons stand under them", "Charts": "Which charts may be drawn, and how", "Your questions": "The bubbles with what the person typed",
        "Suggested questions": "The questions offered at the start. Write your own, separated with <code>|</code>. Use figures and lists of this report", "Period selector": "Quick choices for the period", "Question box": "The line where people type", "Footer": "The small line at the bottom", "Wording": "The words of the box's buttons and its greeting. <code>{name}</code> becomes the person's first name, <code>{assistant}</code> the title"}
def _pane():
    """The names the Format pane shows: {card: (title, {setting: name})}, from the visual's settings.ts"""
    out = {}
    for part in re.split(r"\n(?:export )?class ", rd("Visual/Source-Address/src/settings.ts"))[1:]:
        n = re.search(r'\n\s+(?:public )?name(?:: string)? = "(\w+)"', part); d = re.search(r'\n\s+(?:public )?displayName(?:: string)? = "([^"]+)"', part)
        if n: out[n[1]] = (d[1], {**dict(re.findall(r'\w\("(\w+)",\s*"((?:[^"\\]|\\.)+)"', part)), **dict(re.findall(r'name: "(\w+)",\s*displayName: "((?:[^"\\]|\\.)+)"', part))})
    return out
def fmt():
    pane = _pane()
    c = json.loads(rd("Visual/Source-Address/capabilities.json")); old = json.loads(rd("Visual/Source/capabilities.json")); body = ""
    kind = lambda q: ", ".join(e["displayName"] for e in q["type"]["enumeration"]) if "enumeration" in q["type"] else {"bool": "On or off", "fill": "Colour", "numeric": "Number", "text": "Text", "formatting": "Font" if q.get("displayName") == "Font" else "Number"}[next(iter(q["type"]))]
    for o, v in c["objects"].items():
        name, names = pane[o]; names = {k: x.replace('\\"', '"') for k, x in names.items()}; assert name in KNOW, name; rest = {k for k in v["properties"] if k not in names}; assert all(re.search("Font(Family|Size)$|Bold$|Italic$", k) for k in rest), (o, rest); names.update({k: v["properties"][k]["displayName"] for k in rest})   # (the font control has no names of its own here)
        body += h3(name) + p(KNOW[name] + ".") + table(["Setting", "What you can choose"], *[[f'<b>{esc(names[k])}</b>', esc(kind(q))] for k, q in v["properties"].items()])
    same = {o: set(v["properties"]) for o, v in c["objects"].items()}; other = {o: set(v["properties"]) for o, v in old["objects"].items()}; assert {o: x - {"serverAddress"} for o, x in same.items()} == other, "the two visuals no longer have the same settings"
    n = sum(len(v["properties"]) for v in c["objects"].values())
    return A("format", "Format settings of the visual", f"All {n} settings a report's author finds under Format, part by part.",
        p("Select the Ask My Model box in Power BI and open <b>Format</b>. Both visuals have the same settings. Only the <b>Server address</b> exists just in the one where you [[visual-connect/at-typeaddress|type the address]].") +
        steps.step("s-parts", "The parts under Format.", *[[f"<b>{n}</b>", KNOW[n]] for n in ("Report link", *[pane[o][0] for o in list(c["objects"])[1:]])], w=201, text="In the visual where you type the address, part 1 is called <b>Connection</b>. <b>Title</b> is Power BI's own.") +
        h3("The two fields") + table(["Field", "What it is for"], ["<b>This report</b>", "A main measure, for example Sales. The answer then says when the page's filters show other figures"], ["<b>Viewer name</b>", "A measure that returns the person's name, to greet them by it"]) + body +
        note("Three settings are worth a minute in every report: the <b>Report link</b>, your own <b>Suggested questions</b>, and the <b>Hint text</b> of the question box.", "check"), "visual properties appearance colours fonts report author designer customise")

# ---- what is new
def new(KIT, PANEL):
    return A("new", "What is new", "The changes of the last versions, for the people who install and use them.",
        p(f"The newest versions are <b>kit {KIT}</b>, <b>Server Panel {PANEL}</b> and the visuals of 31 December 2026. Which one needs which: [[versions|Which versions fit together]].") +
        h3("Kit 2.2.70, both visuals and Server Panel 1.7.4, 31 December 2026") + p("The texts of the question box and the fixed replies were rewritten: short, factual, without chatting. What is answered, and how, didn't change: 511 questions were compared before and after.") + table(["Before", "Now"],
            ["Hi! I'm Ask My Model. Ask me anything about this report", "<b>Welcome. Ask a question about this report.</b>"], ["I couldn't match that to this report's figures", "<b>No matching figure was found in this report.</b>"], ["I couldn't find an area called ...", "<b>No area called ... was found in the report data.</b>"],
            ["I can only answer questions about this report's data, so I can't help with that", "<b>Only questions about this report's data are supported.</b>"], ["Click a bar to look inside it; You could also ask", "<b>Select a bar to drill down</b>; <b>Related questions</b>"], ["Something went wrong; I couldn't reach the Ask My Model server", "<b>An error occurred</b>; <b>The Ask My Model server is not reachable</b>"]) +
            p("The new texts of the box need the new visual in each report: [[visual-import|import it]]. The replies need the new kit on the server: [[update|install it]].") +
        h3("Server Panel 1.7.3, 31 December 2026") + p("The texts of the panel were rewritten: shorter, factual, and with one word for one thing. No function changed.") + table(["Before", "Now"],
            ["Everything is working; Working; Enough room", "<b>All systems operational</b>; <b>Healthy</b>"], ["What uses the server: Ask My Model, The rest, Free", "<b>Resource usage</b>: <b>Ask My Model</b>, <b>Other</b>, <b>Available</b>"], ["Parts; Whole server; Used by Ask My Model", "<b>Components</b>; <b>Server resources</b>; <b>Ask My Model resources</b>"],
            ["Signed in now; Who used the AI; Changes made", "<b>Active users</b>; <b>Usage</b>; <b>Change history</b>"], ["Go back to the last version; Update waiting on this PC", "<b>Roll back</b>; <b>Available update</b>"], ["Longest thinking time; Questions side by side; Questions taken at once", "<b>Response time limit</b>; <b>Concurrent questions</b>; <b>Queue limit</b>"],
            ["Who are you here?; Make key; Check and save; Give it", "<b>Your role</b>; <b>Generate key</b>; <b>Connect</b>; <b>Register</b>"]) +
        h3("Server Panel 1.7.2, 31 December 2026") + table(["What", "For whom"],
            ["<b>Changed:</b> <b>Add a server</b> first asks who you are for that server, and shows only your steps. The <b>first admin</b> of a new server gets one command to paste at the server, with the key in it: [[panel-first|Connect the first admin]]. Until now they had to find a small link, save a key in a file and complete a command by hand", "Admins and viewers"],
            ["<b>New:</b> the same command brings your approval key along, when this PC has one. A server without your approval key says so on <b>Home</b>, with the button <b>Register</b>", "Admins"]) +
        h3("Kit 2.2.69, 31 December 2026") + p("From 50 different questions that 50 people asked at the same moment, without the AI.") + table(["What", "For whom"],
            ["<b>Corrected:</b> <i>van load by route</i> and <i>load by route</i> are answered. They were asked back (<i>amount or quantity?</i>) since the report has more figures about the load", "Everyone who asks"],
            ["<b>Corrected:</b> <i>how do I do a load transfer</i> gets the steps, not a question about a figure. Other work asked with <i>do</i>, such as <i>how to do settlement</i>, gets the processes that fit", "Everyone who asks"],
            ["<b>Corrected:</b> <i>how is wastage % calculated</i> explains the percentage. It explained the amount. The same for coverage %, return %, load cut %, overdue % and every other % of the report", "Everyone who asks"],
            ["<b>Renewed:</b> the texts inside the server kits name the pages of the panel as they are called now", "Admins"]) +
        h3("Server Panel 1.7.1, 31 December 2026") + table(["What", "For whom"],
            ["<b>Back, and better:</b> <b>Resource usage</b> on <b>Home</b> compares Ask My Model with the rest: rings for memory, processor and disk, with the figures. A click shows what each part is made of: [[panel-tour/p-use|the rings]]. Panel 1.7.0 didn't have them", "Admins and viewers"],
            ["<b>Corrected:</b> the public address stands in its line. The small words beside the mouse look like the panel, and no longer repeat what the line says already. The bell has no bar at its bottom in a low window. The fields of <b>Activity</b> have names for a screen reader", "Admins and viewers"],
            ["<b>Renewed:</b> the panel's own guide (<kbd>F1</kbd>) describes the new window", "Admins and viewers"]) +
        h3("Server Panel 1.7.0, 31 December 2026") + p("The panel has a new window. Everything it could do is still there. The servers need no update for it.") + table(["What", "For whom"],
            ["<b>New window:</b> the areas as icons on the left, a list beside them, one page, and the details of what you click on the right. The edges can be pulled, and groups and lists can be closed: [[panel-tour|page by page]]", "Admins and viewers"],
            ["<b>New:</b> a search for every page, action and server (<kbd>Ctrl+E</kbd>)", "Admins and viewers"],
            ["<b>New:</b> a bell with what waits, for each server apart: [[panel-tour/p-bell|what stands in it]]", "Admins and viewers"],
            ["<b>New:</b> <b>Updates &gt; All servers</b> shows which server runs which version, and the update file for its kind", "Admins and viewers"],
            ["<b>Changed:</b> admins and viewers are added and removed on the page <b>People</b> itself: [[panel-people|step by step]]", "Admins"],
            ["<b>Changed names:</b> <i>Reports and visual</i> is <b>Reports</b>, <i>Address and security</i> is <b>Security</b>, <i>Updates and backups</i> is <b>Updates</b>", "Admins and viewers"],
            ["<b>Corrected:</b> a button in the details no longer starts while another action still runs. <b>Restart the internet link</b> always says that a temporary address changes with it. A link opens its own page, not the part you visited last", "Admins"]) +
        h3("Kit 2.2.68, Server Panel 1.6.5 and both visuals, 31 December 2026") + p("From a full audit of every part: 66 faults were found and corrected. Then others attacked the corrections, the sign-in and the servers' scripts, and tried both windows the way a screen reader does; what they found was corrected too. None of them showed anybody another person's data.") + table(["What", "For whom"],
            ["<b>Corrected, comparisons:</b> <i>vs last year</i> after <i>sales last month</i> is that month a year earlier. <i>Year on year ... november</i> is November a year earlier. <i>Jan vs feb vs mar</i> shows all three. <i>Last month vs previous month</i> compares. <i>Last 3 months</i> are set against as many days", "Everyone who asks"],
            ["<b>Corrected, follow-ups:</b> <i>in december</i> after an answer about last year is last year's December. <i>Last month</i> after a list of growth stays a list of growth. <i>Top 3</i> after a list of falls keeps the falls", "Everyone who asks"],
            ["<b>Corrected, sentences:</b> a week that is still running is said so, not shown as a fall. An average per month counts full months only. Customers who stopped buying are in the list of those who dropped. A day that doesn't exist, such as <i>30 february</i>, is asked back", "Everyone who asks"],
            ["<b>Corrected:</b> a name that could not be checked, because Power BI didn't answer for a moment, had <i>nothing recorded</i>. Now it asks you to try again", "Everyone who asks"],
            ["<b>Corrected in the box:</b> good and bad colours in long lists with pages. A period you choose no longer throws away the question you are typing. The keyboard keeps its place in menus. A second box on the page follows a sign-in", "Everyone who asks, with the new visual"],
            ["<b>Corrected on Windows servers:</b> the panel could not be connected to a new server at all: Windows refused the text of the two accounts. An update no longer needs 15 GB free", "Admins, on a Windows server"],
            ["<b>Safer restore:</b> it never runs beside an update, never deletes the backup it puts back, and says so before it touches anything when there is no room to undo. A backup from another drive can be put back", "IT"],
            ["<b>Safer:</b> a killed panel leaves no connection and no key behind. One person or a few outside addresses can no longer fill the server's memory, or keep people out who sign in from a network used in the last 14 days", "Everyone"],
            ["<b>Corrected in the panel:</b> a lost connection during an update is <i>no answer came</i>, never <i>not installed</i>. Several AI settings saved together are all sent. A server that moved to a new address can be kept. Viewers can remove a server from their own list", "Admins and viewers"],
            ["<b>Faster when many open a report at once:</b> with 30 people at the same moment, the last ones waited up to 11 seconds, and some were told that Power BI didn't respond. Now 95 of 100 have their first answer within 5 seconds, measured on a PC", "Everyone who asks"],
            ["<b>Corrected:</b> when Power BI says that a sign-in has expired, the box asks you to sign in again. It told you to ask for a permission, which could not help", "Everyone who asks"],
            ["<b>New in the panel:</b> <i>Answer times</i> on <b>Home</b>: how fast the last hour was, and what failed", "Admins and viewers"],
            ["<b>Corrected in the panel:</b> two Windows sessions of one account no longer overwrite each other. A server or an approval key made in one of them could disappear", "Admins and viewers who use a shared or remote PC"],
            ["<b>For people who use a screen reader or the keyboard:</b> the box says the answer once, reads lists as lists and bars with their number. In the panel, the links in the cards are real buttons, and <kbd>Esc</kbd> closes every window again. Pale texts are darker", "Everyone, in the box with the new visual"]) +
        p("<b>After this update:</b> [[visual-get|get the new visual]], import it into each report and publish. Until then the report keeps its old box, which goes on working.") +
        h3("Server Panel 1.6.4, 31 December 2026") + table(["What", "For whom"],
            ["<b>Corrected:</b> <b>Live</b> reads the state at once when it is old: after you switch it on, choose another server, or open the window again. It waited up to half a minute, and changing between windows put it off again and again", "Admins and viewers"],
            ["<b>Corrected:</b> when a slow Live check and a click on <b>Refresh</b> overlap, the newer state stays. The older one could replace it", "Admins and viewers"],
            ["<b>Corrected:</b> a Live check that fails while an action runs no longer covers the words of that action, and choosing another server and back no longer shows a wrong connection error", "Admins"]) +
        p("Only the panel is new. The server and the reports stay as they are.") +
        h3("Kit 2.2.67 and Server Panel 1.6.3, 29 December 2026") + table(["What", "For whom"],
            ["<b>Corrected:</b> a Windows server keeps people signed in when the AI service restarts. After an update, <b>Roll back</b> or a new address everyone still signs in again. A Linux server works as before", "Everyone who asks, on a Windows server"],
            ["<b>Corrected:</b> the panel says what a restart means on this server, and what <b>Replace...</b> needs. Forgotten approval password: [[locked-out|Locked out]]", "Admins"],
            ["<b>Corrected:</b> the settings of a new server no longer name our own report. Your server's settings stay as they are", "New servers"],
            ["<b>Safer:</b> a backup of a Windows server never holds who is signed in, so restoring it signs nobody in", "Admins"]) +
        p("The visual is the same: you don't have to change your reports for this update.") +
        h3("Kit 2.2.66, Server Panel 1.6.2 and both visuals, 29 December 2026") + table(["What", "For whom"],
            ["<b>Better:</b> a month, quarter or year that is still running is said so in the first line. The change is of the last full one", "Everyone who asks"],
            ["<b>Corrected:</b> <i>last six months from max date</i>, <i>up to the latest date</i>, <i>from today</i> say where the period ends. They gave the figure of one day", "Everyone who asks"],
            ["<b>Corrected:</b> a trend <i>by year</i> over a few months is shown by month, not as one bar", "Everyone who asks"],
            ["<b>New:</b> in a list of two changes each arrow <span class=\"ar g\">&#9650;</span> <span class=\"ar b\">&#9660;</span> has its colour. Green is good and red is bad: a rise in returns or wastage is red", "Everyone who asks"],
            ["<b>Corrected:</b> a message that isn't about the report gets that reply also when it names a day, for example <i>why india lost match today</i>", "Everyone who asks"],
            ["<b>Corrected:</b> <i>sales by year and month</i> is a line for each year in every report that has the month's name", "Everyone who asks"],
            ["<b>New:</b> the panel brings the new visuals with it", "Admins, report authors"],
            ["<b>Corrected:</b> <i>by year and month by area</i> gives a column chart. A slip such as <i>coloumn chart</i> is understood", "Everyone who asks"]) +
        p("<b>After this update:</b> for the coloured arrows [[visual-get|get the new visual]] from panel 1.6.2, import it into each report and publish. Everything else works with the visual you have. More about it: [[ask|Ask a question]].") +
        h3("Kit 2.2.65, 29 December 2026") + table(["What", "For whom"],
            ["<b>New:</b> two figures that move in different ways, for example <i>items where sales value grew but volume fell</i>: [[ask|how to ask it]]", "Everyone who asks"],
            ["<b>New:</b> correct an answer in your own words: <i>I asked for sales, not litres</i>, <i>by route, not by area</i>, <i>last month, not this month</i>", "Everyone who asks"],
            ["<b>Better:</b> when only one of two such figures is found, it says so. It never answers half of the question", "Everyone who asks"],
            ["<b>Corrected:</b> <i>by customer</i> after an answer changes that answer. A small change is no longer shown as <i>+0%</i>", "Everyone who asks"]) +
        p("<b>After this update:</b> nothing to do. The visual in the reports stays as it is.") +
        h3("Kit 2.2.64 and Server Panel 1.6.1, 29 December 2026") + table(["What", "For whom"],
            ["<b>Corrected:</b> on a Windows server, messages name what is really there, for example <code>Restart-Service AskMyModel-AI</code>. Before, they named a program that isn't used any more", "IT"],
            ["<b>Corrected:</b> the kit's README files, its web server examples and the server's messages name the panel's buttons as they are today", "Admins, IT"],
            ["<b>Corrected:</b> the panel said <i>set by hand</i> for the response time limit of a new server (80 seconds), although nobody had set it. It now says <i>as installed</i>", "Admins, viewers"],
            ["<b>Unchanged:</b> how questions are read and answered, the rights, the AI models and the settings", "Everyone"]) +
        p("<b>After this update:</b> nothing to do. If you come from a kit before 2.2.63, do what is written under 2.2.63.") +
        h3("Kit 2.2.63, 29 December 2026") + table(["What", "For whom"],
            ["<b>New:</b> new servers start with an AI model that may be used in business. [[ai-settings/at-localmodel|Existing servers: switch once]]", "Admins"],
            ["<b>New:</b> a backup also holds the panel's people, the approval keys and the tunnel token. One command makes [[server-lost|a lost server]] again", "Admins, IT"],
            ["<b>New:</b> on Windows, <code>check.ps1</code> looks at the whole server and says what is wrong", "IT"],
            ["<b>Better:</b> everyday wordings such as <i>what ended in the bin</i>, <i>visits where we sold nothing</i>, <i>did not pay on time</i>", "Everyone who asks"],
            ["<b>Corrected:</b> a damaged backup is refused on Windows, too", "IT"]) +
        p("<b>After this update:</b> switch to the new AI model, make a new backup, and copy it to another place.") +
        h3("Server Panel 1.6.0, 29 December 2026") + table(["What", "For whom"],
            ["<b>New:</b> one look with this documentation: one bar at the top, white pages, the same colours and tables", "Admins, viewers"],
            ["<b>New:</b> windows say one thing at a time. A new server is added in three steps, an address shows only what belongs to its kind, and longer explanations are behind a small <b>i</b>", "Admins"],
            ["<b>New:</b> what runs and what is done is said at the bottom right and leaves by itself. Only what didn't work opens a window: [[panel-tour/at-answers|How the panel answers you]]", "Admins"],
            ["<b>Better:</b> buttons name what they do, such as <b>Restart</b> or <b>Sign out</b>, not OK. A double click starts nothing twice. Before something is removed, Enter keeps it", "Admins"],
            ["<b>Corrected:</b> with Windows' scaling above 100% the words grew but their boxes didn't, so lines were cramped or cut", "Admins, viewers"]) +
        h3("Server Panel 1.5.1, 29 December 2026") + table(["What", "For whom"], ["<b>Corrected:</b> the arrow that folds the menu stays at the same spot, open or folded, and no line of the menu moves", "Admins, viewers"], ["<b>Better:</b> the guide inside the panel has the new look of this documentation", "Admins, viewers"]) +
        h3("Server Panel 1.5.0, 29 December 2026") + table(["What", "For whom"], ["<b>New:</b> Home says in one sentence how the server is, and what there is to do, with a button for each", "Admins, viewers"], ["<b>New:</b> the AI's part and the rest of the server in one picture", "Admins, viewers"], ["<b>New:</b> a menu that folds, and a <b>Guide</b> button (F1)", "Admins, viewers"]) +
        h3("Kit 2.2.61 and both visuals, 24 December 2026") + table(["What", "For whom"], ["<b>Better:</b> a message that asks for no number gets a proper reply, not a figure", "Everyone who asks"], ["<b>Corrected:</b> after signing out, no answers stay on the screen", "Everyone who asks"], ["<b>Corrected:</b> nothing is cut off in a narrow box", "Report authors"]) +
        p("<b>After this update:</b> [[visual-get|get the new visual]], import it into each report and publish. The report keeps its old visual until then.") + p("Older versions: [[history|How it grew]]. What is still open: [[open|Known limits and open points]]."), "release notes changelog updates versions changes latest")

# ---- more words of the log
WORDS = [("<b>Start and people</b>", ""), ("listening", "The service has started. <code>version</code> says which one"), ("report_warmed", "A report is prepared, and the AI has read its instructions"), ("model_read", "The names and figures of a report's model were read, and how many"), ("model_structure_changed", "The model has changed since the last time. It is read again"), ("report_access_denied", "Someone may not open this report. <code>user</code> says who"),
    ("<b>Understanding</b>", ""), ("two_changes_read", "Two figures that move in different ways were understood, with their directions"), ("end_date_words_read", "Words such as <i>from max date</i> were read as the end of the period"), ("trend_grain", "A trend was shown by a finer grain than asked, because one point is no trend"), ("coarser_grain_dropped", "The year beside a month that has its year was left out"), ("correction_read", "The message corrects the last answer"), ("shape_not_read", "The rules didn't understand it. The AI is asked. <code>why</code> names the reason"), ("plan_cache_hit", "The same question was understood before. No AI was needed"), ("plan_retry", "The AI's plan failed a check and it was asked once more"), ("second_look", "The AI was asked <i>A or B?</i>. <code>taken</code> says whether the figure was changed"), ("words_not_used", "Words of the question that were left out. The person sees them, too"), ("figure_not_guessed", "Nothing fitted well enough, so the person was asked"), ("follow_up_refined", "A short message changed the last answer, such as <i>by route</i>"), ("glossary_entries_not_used", "Glossary lines that name a figure this report doesn't have. Correct them"),
    ("<b>AI</b>", ""), ("planner_ollama_stats", "How long the local AI took: <code>promptS</code> for reading, <code>genS</code> for writing"), ("ai_busy", "Too many AI questions at once. Someone was told to wait"), ("ai_api_failed", "The cloud AI failed. The local AI read this question"), ("ollama_warm", "The model is loaded and ready"),
    ("<b>Power BI</b>", ""), ("dax_result", "How many rows came back"), ("member_lookup", "A name was looked up in the report's data, with the person's own rights"), ("data_range_changed", "The report has newer data")]
def words():
    src = "".join(open(f, encoding="utf-8").read() for f in [os.path.join(ROOT, "Service", "Source", "server.js"), *glob.glob(os.path.join(ROOT, "Service", "Source", "src", "**", "*.js"), recursive=True)])
    for k, v in WORDS: assert not v or f'"{k}"' in src or f"{k.replace('planner_', '')}" in src, ("a word that the log no longer has:", k)
    out, head, rows_ = "", "", []
    for k, v in [*WORDS, ("", "")]:
        if v: rows_.append([code(k), v]); continue
        if rows_: out += h3(f"More words: {head}") + table(["Word in the log", "Meaning"], *rows_); rows_ = []
        head = re.sub(r"<[^>]+>", "", k).lower() if "AI" not in k and "Power" not in k else re.sub(r"<[^>]+>", "", k)
    return out

# ---- small additions to other topics
KEYS = [["<code>model</code>, <code>datasetId</code>", "The report this glossary belongs to", "The report's title. Another report never uses it"], ["<code>context</code>", "What the business is, in a few words", "a van-sales business"], ["<code>dashboard</code>", "The page file", "<code>../dashboards/my-report.json</code>"], ["<code>primaryMeasure</code>", "The report's main figure", "Net Sales"],
    ["<code>useHidden</code>", "Hidden tables and figures that may be used all the same", "A figure only the pages use"], ["<code>ignoreMeasures</code>", "Figures that are never offered", "A helper measure"], ["<code>lowerIsBetter</code>, <code>higherIsBetter</code>", "Whether a rise is bad or good, when the name doesn't say it", "Returns: lower is better"], ["<code>unitPairs</code>", "The same figure in pieces and in litres", "Closing stock in both units"], ["<code>overTime</code>", "The figure to use for a trend, when it is another one", "A share on its latest date"], ["<code>examples</code>", "A question with its right plan", "For wordings that nothing else explains"], ["<code>optional</code>", "Lines for a figure that the model will get later", "No warning until then"]]
SCRIPTS = [["check-config.js --live", "Reads the settings, the AI and the port, and says what is wrong"], ["check-service.js", "The same for a server: sign-in, address, Power BI"], ["index-model.js, index-report.js", "Make a report's knowledge: [[teach|Teach the AI a report]]"], ["rls-check.js", "Everyone gets their own numbers: [[proof/proof-4|the measured check]]"], ["feedback-report.js", "A page with the thumbs down and the questions that got no answer"], ["ai-test.js, receive-definition.js", "Used by the server's own actions. Not by hand"]]
KITFILES = {"Linux": [["install.sh", "Installs everything. Safe to run again"], ["update.sh", "Installs a newer kit; <code>--rollback</code> goes back"], ["backup.sh, restore.sh", "[[backup|Back up]], [[restore|restore]]"], ["check.sh", "Everything at a glance"], ["panel-access.sh", "The [[panel-first/at-firstadmin|first admin]], a new approval key, or no panel access at all"], ["folders.sh, node-runtime.sh, node-version", "Used by the others"]],
    "Windows": [["install.ps1", "Installs; <code>-Update</code> installs a newer kit. Safe to run again"], ["askmymodel-admin.cmd", "All actions: status, logs, backup, restore, rollback"], ["check.ps1", "The whole server, with what is wrong. <code>-Report &lt;file&gt;</code> writes it down"], ["panel-access.ps1", "The [[panel-first/at-firstadmin|first admin]], a new approval key, or no panel access at all"], ["uninstall.ps1", "[[remove|Takes Ask My Model off the server]]"], ["panel-accounts.ps1", "Used by the others"]]}
def kitfiles(which): return h3("The scripts in the kit folder") + table(["File", "What it does"], *[[", ".join(code(x) for x in f.split(", ")), t] for f, t in KITFILES[which]])
def scripts(): return h3("Useful scripts") + p("In <code>Service\\Source\\scripts</code>. Start them with <code>node scripts\\&lt;name&gt;</code>.") + table(["Script", "What it does"], *[[", ".join(code(x) for x in f.split(", ")), t] for f, t in SCRIPTS])
