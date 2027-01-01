# Ask My Model guides: the shared steps. `client` = the guide goes to a client (no paths of our own PC in it).
import re, os, questions
from gl import *
from steps import step
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
rd = lambda f: open(os.path.join(ROOT, f), encoding="utf-8").read()
KIT = re.search(r"BRIDGE_VERSION = `([\d.]+)", rd("Service/Source/src/config/config.js")).group(1)
PANEL = re.search(r'ServerPanelVersion = "([\d.]+)"', rd("Server-Panel/Source/panel/Core.cs")).group(1)
OLLAMA = re.search(r'"ollama":\s*"([\d.]+)"', rd("Service/Source/data/model-library.json")).group(1)
NODE = re.sub(r"\D", "", rd("Server-Kit/Source/node-version"))
LK, WK = f"Ask-My-Model-ServerKit-{KIT}.tar.gz", f"Ask-My-Model-ServerKit-Windows-{KIT}.tar.gz"
SETUP = "Ask-My-Model-ServerPanel-Setup.exe"
LB, WB = "/data/ask-my-model", r"C:\AskMyModel-Server"
WPS = "powershell -ExecutionPolicy Bypass -File "

import tarfile
def kit_models():
    for f in (os.path.join(ROOT, "Server-Kit", "Releases", "Linux", LK), os.path.join(ROOT, "Build-Tools", "out", LK)):
        if os.path.exists(f):
            with tarfile.open(f) as t: return sorted({m.name.split("/")[2] for m in t.getmembers() if re.match(r"[^/]+/models/[^/]+/definition\.json$", m.name)})
    return []

# ------------------------------------------------------------------------------------------------ Microsoft Entra
def entra():
    return sec("Register the app in Microsoft Entra",
        p("Every person who asks a question signs in with their own Microsoft account. For that, your organisation needs one <b>app registration</b>. It has no password (secret) and no redirect address. An Entra admin does this once."),
        way("m", "in the Entra admin center (about 10 minutes)"),
        ol("Open <b>[[https://entra.microsoft.com|entra.microsoft.com]]</b> and go to <b>Entra ID &gt; App registrations &gt; New registration</b>.",
           "Name: <b>Ask My Model</b>. Supported account types: <b>Accounts in this organizational directory only</b>. Redirect URI: leave it empty. Click <b>Register</b>.",
           "<span id=\"x-public\"></span>In the app, open <b>Authentication</b>, then the <b>Settings</b> tab (older portals: <b>Advanced settings</b>). Set <b>Allow public client flows</b> to <b>Yes / Enabled</b> and click <b>Save</b>.",
           "Open <b>API permissions &gt; Add a permission &gt; Power BI Service &gt; Delegated permissions</b>. Tick <b>Dataset.Read.All</b> and <b>Report.Read.All</b>, then <b>Add permissions</b>.",
           "<span id=\"x-consent\"></span>Click <b>Grant admin consent for</b> your organisation, so people are not asked one by one.",
           "<span id=\"x-ids\"></span>Open <b>Overview</b> and copy the <b>Application (client) ID</b> and the <b>Directory (tenant) ID</b>. The server installer asks for both. They are not secrets."),
        way("a", "with the Azure CLI (the same result, for admins who prefer a script)"),
        p('Install it once with <code>winget install Microsoft.AzureCLI</code>, open a new PowerShell window, and run this as an Entra admin:'),
        cmd(ANY, '''az login --allow-no-subscriptions
$pbi = "00000009-0000-0000-c000-000000000000"
$app = az ad app create --display-name "Ask My Model" --sign-in-audience AzureADMyOrg --is-fallback-public-client true --query appId -o tsv
foreach ($name in "Dataset.Read.All", "Report.Read.All") {
    $id = az ad sp show --id $pbi --query "oauth2PermissionScopes[?value=='$name'].id" -o tsv
    az ad app permission add --id $app --api $pbi --api-permissions "$id=Scope"
}
az ad sp create --id $app
Start-Sleep 20
az ad app permission admin-consent --id $app
"Application (client) ID: $app"
"Directory (tenant) ID:   $(az account show --query tenantId -o tsv)"''', "the two IDs at the end. Then open the app in the Entra admin center and check that both permissions say <b>Granted</b>."),
        note("Microsoft advises blocking the code sign-in (device code flow) where it isn't needed, and your organisation may already do so with a <b>[[https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows|Conditional Access]]</b> policy. Ask My Model needs that sign-in: exclude the Ask My Model users from the block, and ideally allow it only from your trusted networks or devices.", "warn"),
        note("<span id=\"x-readwrite\"></span>Only if you want to use <b>[[teach/x-panel|Update report knowledge]]</b> in the Server Panel: also add the delegated permission <b>SemanticModel.ReadWrite.All</b> and grant admin consent. Ask My Model only reads the model's definition with it; Microsoft offers no read-only permission for that."))

def tenant():
    return sec("Power BI admin settings",
        p("A Power BI (Fabric) admin checks four settings. Sign in to <b>[[https://app.fabric.microsoft.com|app.fabric.microsoft.com]]</b> and open <b>OneLake catalog &gt; Govern &gt; Configurations &gt; Tenant settings</b>. If your region doesn't have that yet: <b>Settings (gear) &gt; Admin portal &gt; Tenant settings</b>."),
        table(["Setting", "Where", "Must be", "Without it"],
            ["Allow visuals created using the Power BI SDK", "Power BI visuals", "<b>Enabled</b> for the Ask My Model users (it is off by default)", "The Ask My Model box doesn't load"],
            ["Add and use certified visuals only (block uncertified)", "Power BI visuals", "<b>Disabled</b>", "The Ask My Model box doesn't load"],
            ["Allow access to the browser's local storage", "Power BI visuals", "<b>Enabled</b>", "People sign in again after every page change"],
            ["<span id=\"x-execute\"></span>Semantic Model Execute Queries REST API", "Integration settings", "<b>Enabled</b> for the Ask My Model users", "Every question fails"]),
        p("A change can take up to 15 minutes to reach everyone."),
        note("Your company doesn't allow visuals from files? The admin can add Ask My Model as an <b>[[https://learn.microsoft.com/en-us/fabric/admin/organizational-visuals|organizational visual]]</b> instead (<b>Admin portal &gt; Organizational visuals &gt; Add visual &gt; From a file</b>). Then the first two settings can stay as they are."))

def reportusers():
    return sec("Give people access to the reports",
        p("People who ask questions need <b>no account on the server and no panel</b>. They need these in Power BI:"),
        table(["What", "How", "Why"],
            ["A way to open the report", "Workspace role <b>Viewer</b>, a share, or an app, plus a licence that lets them open it (Pro, Premium Per User, or a report on Premium / Fabric capacity)", "Power BI's own rule"],
            ["<b>Build</b> permission on the report's semantic model", "Semantic model &gt; <b>More options (...) &gt; Manage permissions</b>; or tick <b>Allow recipients to build content</b> when sharing", "Microsoft allows queries only with [[https://learn.microsoft.com/en-us/power-bi/connect-data/service-datasets-build-permissions|Build]]"],
            ["A row-level security role, if the model has roles", "Semantic model &gt; <b>More options (...) &gt; Security</b>, add the person or group to a role", "Without a role they get no data"]),
        note("[[https://learn.microsoft.com/en-us/fabric/security/service-admin-row-level-security|Row-level security]] doesn't limit workspace <b>Admins, Members and Contributors</b>: they see all rows, in the report and in Ask My Model. Give people the <b>Viewer</b> role when their data must be limited.", "warn"),
        note("Use security groups instead of single people: add the group once, then only change its members."))

def appusers(win):
    f = WB + r"\config\.env" if win else LB + "/config/.env"
    edit = cmd(WIN, f"notepad {f}\nRestart-Service AskMyModel-AI") if win else cmd(LX, f"sudo -u askmymodel nano {f}\nsudo systemctl restart ask-my-model")
    return (h3("Tell the server about your reports")
        + p("Power BI tells the server which model a report uses only for people with a role in the workspace. For people who come through a <b>share or an app</b>, name the reports yourself. Open the settings file, find the line <code>ASKMYMODEL_SERVICE_REPORT_MODELS</code>, take away the <code>#</code> in front of it and write your reports. When everyone has a workspace role, leave the <code>#</code>:")
        + cmd("The line in the settings file", "ASKMYMODEL_SERVICE_REPORT_MODELS=<report id>:<model id>,<second report id>:<its model id>")
        + p("The report ID is the part after <code>/reports/</code> in the report's web address. The model ID is the part after <code>/datasets/</code> in the address of the model's <b>Settings</b> page.") + edit
        + note("The settings file also holds the server's secret keys. Never send it to anyone, never paste it into a chat, and change only the line you need.", "stop"))

# ------------------------------------------------------------------------------------------------ Linux
def lx_need():
    return sec("What you need",
        table(["Item", "Needed"],
            ["Server", "Ubuntu <b>24.04 LTS</b> (the installer stops on anything else): a cloud VM or a server in your office"],
            ["Size", "4 or more CPU cores, 8 GB free memory (16 GB is better), 20 GB free disk. No graphics card needed"],
            ["A <code>/data</code> disk", "The installer needs <code>/data</code> to be mounted. [[server-disk|Prepare the data disk]] shows how, with or without a second disk"],
            ["Outgoing internet", "Always: <code>login.microsoftonline.com</code>, <code>api.powerbi.com</code>. While installing: Ubuntu's package servers, <code>nodejs.org</code>, <code>ollama.com</code>, <code>registry.ollama.ai</code>, <code>github.com</code>. With a Cloudflare address: Cloudflare, also on port 7844"],
            ["Incoming", "SSH (port 22), only from the admins' addresses. Port 443 only if you use your [[address/at-owndomain|own web server]]. <b>Never open 3220 or 11434</b>"],
            ["Two IDs", "The Application (client) ID and Directory (tenant) ID from [[entra|Microsoft Entra]]"],
            ["The kit", f"<code>{LK}</code> and its <code>.sha256</code> file"]))
def lx_login():
    return sec("Sign in to the server for the first time",
        p("You need the server's address, a user name (often <code>ubuntu</code> on a cloud server) and its password or key file from whoever made the server."),
        way("Option A", "PuTTY"),
        ol("Install PuTTY with <code>winget install PuTTY.PuTTY</code> (in PowerShell) and open it. Without winget, use [[https://www.chiark.greenend.org.uk/~sgtatham/putty/|its author's own site]].",
           "<b>Host Name</b>: the server's address. <b>Port</b>: 22. <b>Connection type</b>: SSH.",
           "Only if you were given a <b>key file</b>: PuTTY needs the <code>.ppk</code> kind. Open <b>PuTTYgen &gt; Conversions &gt; Import key</b>, choose the file, then <b>Save private key</b>. In PuTTY choose it under <b>Connection &gt; SSH &gt; Auth &gt; Credentials &gt; Private key file</b>.",
           "Go back to <b>Session</b>, type a name under <b>Saved Sessions</b> and click <b>Save</b>, then <b>Open</b>.",
           "The first time, PuTTY shows the server's fingerprint. Compare it with the one from your server provider, then click <b>Accept</b>.",
           "Type the user name, press Enter, then the password. <b>Nothing shows while you type a password</b>; that is normal. To paste in PuTTY, right-click."),
        way("Option B", "Windows' own terminal (nothing to install)"),
        cmd(PC, "ssh <user>@<server address>\n\n# with a key file:\nssh -i C:\\keys\\<key file> <user>@<server address>", "a line that ends with <code>$</code>. You are now working on the server."),
        h3("Check that you may administer the server"),
        cmd(LX, "sudo whoami", "<code>root</code>"),
        h3("Make your own administrator account (recommended)"),
        p("Use your own named account instead of the shared one. Type a name in place of <code>&lt;your name&gt;</code>, in small letters."),
        cmd(LX, "sudo adduser <your name>\nsudo usermod -aG sudo <your name>\n\n# only if you sign in with a key file: let the new account use the same key\nsudo mkdir -p /home/<your name>/.ssh\nsudo cp ~/.ssh/authorized_keys /home/<your name>/.ssh/\nsudo chown -R <your name>:<your name> /home/<your name>/.ssh\nsudo chmod 700 /home/<your name>/.ssh\nsudo chmod 600 /home/<your name>/.ssh/authorized_keys"),
        p("Open a <b>second</b> window, sign in with the new account and run <code>sudo whoami</code> there. Close the first window only when that works."),
        note("Don't use the names <code>askadmin</code>, <code>askview</code> or <code>askmymodel</code>. Ask My Model makes those itself: they are for the Server Panel and the service, and nobody signs in with them.", "warn"))
def lx_data():
    return sec("Prepare the data disk",
        cmd(LX, "lsb_release -ds\ndf -h /\nmountpoint /data", "Ubuntu 24.04, enough free space, and <code>/data is a mountpoint</code>. If so, go on with [[server-copy|the next step]]."),
        p("If it says <code>/data is not a mountpoint</code> or there is no such folder, use one of these:"),
        way("Option A", "No second disk: keep the data on the main disk"),
        cmd(LX, "sudo mkdir -p /srv/askmymodel-data /data\necho '/srv/askmymodel-data /data none bind 0 0' | sudo tee -a /etc/fstab\nsudo systemctl daemon-reload\nsudo mount -a\nmountpoint /data", "<code>/data is a mountpoint</code>"),
        way("Option B", "A new, empty second disk"),
        cmd(LX, "lsblk -f"),
        p("Find the new disk: the right size, no FSTYPE and no MOUNTPOINTS. It is called something like <code>sdb</code>."),
        note("The next command <b>erases that disk</b>. Check its name twice. If the disk already holds anything, stop and ask your IT team.", "stop"),
        cmd(LX, "sudo mkfs.ext4 /dev/<disk name>\nsudo mkdir -p /data\necho \"UUID=$(sudo blkid -s UUID -o value /dev/<disk name>) /data ext4 defaults,nofail 0 2\" | sudo tee -a /etc/fstab\nsudo systemctl daemon-reload\nsudo mount -a\nmountpoint /data", "<code>/data is a mountpoint</code>"))
def lx_copy(client):
    src = "the folder with the kit" if client else r"C:\AskMyModel\Server-Kit\Releases\Linux"
    return sec("Copy the kit to the server",
        way("Option A", "one command"),
        cmd(PC, f'cd "<{src}>"\nscp {LK} {LK}.sha256 <user>@<server address>:/tmp/' if client else f"cd {src}\nscp {LK} {LK}.sha256 <user>@<server address>:/tmp/"),
        p("With a key file, add <code>-i C:\\keys\\&lt;key file&gt;</code> right after <code>scp</code>."),
        way("Option B", "[[https://winscp.net/eng/download.php|WinSCP]], with the mouse"),
        p("Install it with <code>winget install WinSCP.WinSCP</code>, sign in with the same address and user as in PuTTY, and drag both files into <code>/tmp</code>."),
        h3("Check the file and unpack it"),
        p("The <code>.sha256</code> file holds the kit's <b>checksum</b>: a code worked out from the whole file. The command works it out again at the server. The same code means that the file arrived complete and unchanged."),
        cmd(LX, f"cd /tmp && sha256sum -c {LK}.sha256\nmkdir -p ~/askmymodel-kit\ntar -xzf /tmp/{LK} -C ~/askmymodel-kit\ncd ~/askmymodel-kit/ask-my-model-server\nls", f"<code>{LK}: OK</code>, then a list with <code>install.sh</code> in it. If it doesn't say OK, copy the file again."))
def lx_install():
    return sec("Install Ask My Model",
        way("a", "one command does everything (10 to 30 minutes, about 4 GB to download)"),
        cmd(LX, "cd ~/askmymodel-kit/ask-my-model-server\nsudo ASKMYMODEL_SERVICE_CLIENT_ID=<Application (client) ID> ASKMYMODEL_SERVICE_TENANT_ID=<Directory (tenant) ID> ./install.sh", "<code>installed.</code> near the end, after a list of checks. A line about a missing public address is normal now: you [[address|give it one later]]."),
        p(f"It installs Node.js {NODE}, the AI engine (Ollama) with the AI model and the search model, the Cloudflare program and the Ask My Model service, and it makes the server's secret keys (never shown). It doesn't touch Apache, MySQL, PHP or other applications, and it opens no firewall port. You can run it again safely: it keeps your settings."),
        note("If it ends with <code>STOPPED:</code>, the words after it say why. Fix that and run the same command again. <code>the AI service was installed but does not answer</code> means the log has the reason: <code>journalctl -u ask-my-model -n 80</code>."),
        appusers(False))
def zone(win):
    f = WB + r"\config\.env" if win else LB + "/config/.env"
    return sec("Set the server's time zone",
        p("Words like <b>today</b> and <b>this month</b> follow the server's own clock. Many cloud servers run on UTC. Then the day starts some hours late for your users, and a question asked just after midnight answers for the day before."),
        cmd(WIN, "Get-TimeZone") if win else cmd(LX, "timedatectl | grep 'Time zone'"),
        p("If that isn't your users' time zone, add one line to the settings file, with the name from the [[https://en.wikipedia.org/wiki/List_of_tz_database_time_zones|<b>TZ identifier</b> list]] (for example <code>Asia/Riyadh</code>, <code>Asia/Muscat</code>, <code>Asia/Kolkata</code>). It changes Ask My Model only, nothing else on the server:"),
        cmd("The line in the settings file", "TZ=Asia/Riyadh"),
        cmd(WIN, f"notepad {f}\nRestart-Service AskMyModel-AI") if win else cmd(LX, f"sudo -u askmymodel nano {f}\nsudo systemctl restart ask-my-model"))
def restore(win):
    a = WB + "\\kit\\askmymodel-admin.cmd"
    kept = table(["In the backup", "Not in the backup"], ["The settings file with the secret keys (also the key of the cloud AI in use), report knowledge, pinned questions", "The AI models (downloaded again), logs and usage counts"], ["The panel's people, the approval keys, the fixed address with its tunnel token, the saved cloud AIs", "The certificate and settings of your own web server; the server's own fingerprint"])
    if win:
        steps = cmd(WIN, f"# 1. choose the backup (newest first)\nGet-ChildItem {WB}\\backups | Sort-Object LastWriteTime -Descending\n\n# 2. put it back\n{a} restore {WB}\\backups\\<backup file>", "<code>restored: settings, report knowledge and pinned questions</code>")
        new = cmd(WIN, f"{a} restore C:\\Users\\Administrator\\Downloads\\<backup file> --access", "the same line, then the number of people, and this server's new fingerprint.")
        chk = cmd(WIN, f"powershell -ExecutionPolicy Bypass -File {WB}\\kit\\check.ps1", "<code>0 wrong</code> at the end.")
    else:
        steps = cmd(LX, f"# 1. choose the backup (newest first)\nsudo ls -1t {LB}/backups\n\n# 2. put it back\nsudo {LB}/kit/restore.sh {LB}/backups/<backup file>", "<code>restored: settings, report knowledge and pinned questions</code>")
        new = cmd(LX, f"sudo {LB}/kit/restore.sh ~/<backup file> --access", "the same line, then the number of people, and this server's new fingerprint.")
        chk = cmd(LX, f"sudo {LB}/kit/check.sh", "the release, both services <code>active</code> and an answer from the bridge.")
    return sec("Restore a backup",
        p("Use this when settings or report knowledge were damaged or changed by mistake. When only a new <b>version</b> misbehaves, use <b>[[update/at-rollback|Roll back]]</b> instead: it is quicker and changes no settings."), kept,
        h3("On the same server"), steps, p("The restore reads the whole backup first and refuses a damaged or foreign one. It backs up what is there now. If the AI service doesn't answer with the restored settings, everything is put back as it was. Files made after the backup stay where they are. It never runs beside an update, and it needs room to unpack the backup twice. A backup from another folder or drive keeps this server's own folders."),
        h3("On a new server, after the old one is lost"), p("[[server-install|Install the same kit]] first, and copy the backup to the new server. <code>--access</code> brings back the panel's people and the approval keys, too:"), new,
        h3("Check"), chk,
        "",
        note("Tried in [[proof/proof-3|a drill]] on practice folders, with damaged and foreign backups. Not yet on a customer's live server: try it once on a spare one before you need it.", "warn"))
def lx_manual():
    return sec("Manual installation, part by part",
        p("Use this when a download is blocked, or when your IT team wants to install and check each part itself. The installer uses the parts it finds and skips their download, so the end result is the same."),
        h3("1. Base packages"),
        cmd(LX, "sudo apt-get update\nsudo apt-get install -y curl ca-certificates openssl zstd xz-utils libatomic1"),
        h3("2. The AI engine, at the version Ask My Model was tested with"),
        cmd(LX, f"curl -fsSL https://ollama.com/install.sh -o /tmp/ollama-install.sh\nless /tmp/ollama-install.sh\nsudo OLLAMA_VERSION={OLLAMA} sh /tmp/ollama-install.sh\nollama --version", f"version <code>{OLLAMA}</code>. (<code>less</code> lets you read the script first; press <b>q</b> to leave it.)"),
        h3("3. The Cloudflare program (skip it if you will only use your own web server)"),
        cmd(LX, "curl -fsSL -o /tmp/cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$(dpkg --print-architecture).deb\nsudo dpkg -i /tmp/cloudflared.deb\ncloudflared --version"),
        note("Without the Cloudflare program, the installer still tries to download it. If GitHub is blocked, copy the <code>.deb</code> file to the server and run the <code>dpkg</code> line."),
        h3("4. The rest"),
        p(f"Now run the installer as described under <b>[[server-install|Install Ask My Model]]</b>. It puts Node.js {NODE} in its own folder (from [[https://nodejs.org/en/download|nodejs.org]], checked against the published checksum; with no internet it uses a Node.js 20 or newer that is already on the server), downloads the two AI models, and makes the accounts, folders, settings and services."),
        h3("5. Settings by hand"),
        p("If you installed without the two IDs, put them in the settings file now. Change only these two lines:"),
        cmd(LX, f"sudo -u askmymodel nano {LB}/config/.env") + p("Fill in these two lines. Save with <b>Ctrl+O</b> and <b>Enter</b>, leave with <b>Ctrl+X</b>:") + cmd("The two lines in the settings file", "ASKMYMODEL_SERVICE_CLIENT_ID=<Application (client) ID>\nASKMYMODEL_SERVICE_TENANT_ID=<Directory (tenant) ID>") + p("Then restart the AI service:") + cmd(LX, "sudo systemctl restart ask-my-model"),
        h3("6. Check each part"),
        cmd(LX, "systemctl status ask-my-model ollama --no-pager\ncurl -s http://127.0.0.1:3220/ping\nollama list\nsudo ss -ltnp | grep -E ':(3220|11434) '", "both services <code>active (running)</code>, <code>\"ok\":true</code>, two models, and both ports on <code>127.0.0.1</code> only."))
def lx_day():
    return sec("Everyday commands at the server",
        p("Everything here can also be done with a button in the Server Panel. Use the commands when the panel can't connect."),
        table(["To do this", "Command on the server"],
            ["See everything at once", f"<code>sudo {LB}/kit/check.sh</code>"],
            ["Status, as the panel reads it", "<code>sudo askmymodel-admin status</code>"],
            ["Follow the log live (Ctrl+C stops)", "<code>journalctl -u ask-my-model -f</code>"],
            ["The last 100 log lines", "<code>sudo askmymodel-admin logs bridge 100</code>"],
            ["Restart the AI service (people sign in again)", "<code>sudo systemctl restart ask-my-model</code>"],
            ["Restart the AI engine", "<code>sudo systemctl restart ollama</code>"],
            ["Back up now", f"<code>sudo {LB}/kit/backup.sh</code>"],
            ["Go back to the version before", f"<code>sudo {LB}/kit/update.sh --rollback</code>"],
            ["All other actions", "<code>sudo askmymodel-admin help</code>"]),
        h3("Switch on the daily backup (once)"),
        p("The installer doesn't schedule backups. This makes one every night at 02:15 and keeps the newest 14:"),
        cmd(LX, f"(sudo crontab -l 2>/dev/null; echo '15 2 * * * {LB}/kit/backup.sh >/dev/null 2>&1') | sudo crontab -\nsudo crontab -l"),
        note(f"Backups stay in <code>{LB}/backups</code> on the same server and hold its secret keys. If you copy them elsewhere, keep them encrypted. They also hold the panel's people, the approval keys and the tunnel token. To put one back: [[restore|Restore a backup]].", "warn"))
def lx_update(client):
    return sec("Update to a new version",
        way("a", "from the panel (recommended)"),
        p("<b>Updates &gt; Install update...</b>, choose the new kit file, type your approval password. The server checks the approval, makes a backup, switches, and goes back by itself if the new version doesn't answer."),
        way("m", "at the server"),
        cmd(LX, "mkdir -p ~/askmymodel-new && tar -xzf /tmp/Ask-My-Model-ServerKit-<new version>.tar.gz -C ~/askmymodel-new\ncd ~/askmymodel-new/ask-my-model-server\nsudo ./update.sh"),
        p(f"Your settings, report knowledge and saved questions are kept. To go back: <code>sudo {LB}/kit/update.sh --rollback</code>."),
        h3("Take Ask My Model out of use"),
        cmd(LX, f"sudo {LB}/kit/panel-access.sh --remove\nsudo systemctl disable --now ask-my-model ask-my-model-quicktunnel ask-my-model-namedtunnel\n\n# only if nothing else on this server uses Ollama: it keeps several GB of memory\nsudo systemctl disable --now ollama", "the services stop and no panel can connect. The files stay in <code>/data/ask-my-model</code>, so nothing is lost."))

# ------------------------------------------------------------------------------------------------ Windows
def win_need():
    return sec("What you need",
        table(["Item", "Needed"],
            ["Server", "Windows Server 2019, 2022 or 2025; or a Windows 10 / 11 PC (64-bit, version 1809 or newer) that stays on"],
            ["Size", "8 GB of memory (16 GB is better) and <b>15 GB free disk</b> (the installer stops below that). No graphics card needed"],
            ["Outgoing internet", "Always: <code>login.microsoftonline.com</code>, <code>api.powerbi.com</code>. While installing: <code>nodejs.org</code>, <code>github.com</code>, <code>registry.ollama.ai</code> and Windows Update. With a Cloudflare address: Cloudflare, also on port 7844"],
            ["Incoming", "SSH (port 22), only from the admins' addresses. Port 443 only if you use [[address/at-owndomain|IIS]]. <b>Never open 3220 or 11434</b>"],
            ["Two IDs", "The Application (client) ID and Directory (tenant) ID from [[entra|Microsoft Entra]]"],
            ["The kit", f"<code>{WK}</code> and its <code>.sha256</code> file"]),
        note("The Windows kit was tested automatically on Windows 11, not yet on a live Windows Server. Install it on a spare server first.", "warn"))
def win_login():
    return sec("Sign in to the server for the first time",
        ol("On your PC press <b>Windows + R</b>, type <code>mstsc</code> and press Enter (Remote Desktop).",
           "<b>Computer</b>: the server's address. Click <b>Connect</b> and sign in with the administrator account you were given.",
           "On the server, right-click <b>Start</b> and choose <b>Terminal (Admin)</b> or <b>Windows PowerShell (Admin)</b>. All commands for the Windows server go in that window."),
        cmd(WIN, "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)\n[Environment]::OSVersion.Version\nGet-PSDrive C | Select-Object Used, Free", "<code>True</code>, a build number of 17763 or higher, and more than 15 GB (15000000000) free."),
        h3("Make your own administrator account (recommended)"),
        cmd(WIN, "$password = Read-Host -AsSecureString 'Password for the new account'\nNew-LocalUser -Name '<your name>' -Password $password\nAdd-LocalGroupMember -SID 'S-1-5-32-544' -Member '<your name>'"),
        p("Sign out, sign in with the new account and go on. On a domain, ask IT for a domain account that is an administrator of this server instead."),
        note("Don't use the names <code>askadmin</code> or <code>askview</code>. Ask My Model makes those itself for the Server Panel; they can't sign in at the screen.", "warn"))
def win_install(client):
    src = "your PC" if client else r"C:\AskMyModel\Server-Kit\Releases\Windows"
    return sec("Install Ask My Model",
        p(f"Copy <code>{WK}</code> and its <code>.sha256</code> file from {src if client else '<code>'+src+'</code>'} to the server's <b>Downloads</b> folder (in Remote Desktop: Ctrl+C on your PC, Ctrl+V on the server)."),
        h3("Check the file and unpack it"),
        p("The <code>.sha256</code> file holds the kit's <b>checksum</b>: a code worked out from the whole file. The command works it out again at the server. The same code means that the file arrived complete and unchanged."),
        cmd(WIN, f"cd $env:USERPROFILE\\Downloads\n(Get-FileHash .\\{WK}).Hash -eq (Get-Content .\\{WK}.sha256).Split(' ')[0]\ntar -xzf {WK}\ncd ask-my-model-server-windows", "<code>True</code>. If it says False, copy the file again."),
        way("a", "one command does everything (10 to 30 minutes, about 4 GB to download)"),
        cmd(WIN, WPS + ".\\install.ps1 -ClientId <Application (client) ID> -TenantId <Directory (tenant) ID>", "<code>installed.</code> near the end."),
        table(["Add this", "When"],
            ["<code>-Base D:\\AskMyModel-Server</code>", "To install on another drive (a path without spaces)"],
            ["<code>-SkipModels</code>", "To download the AI models later, from the panel"],
            ["<code>-KeepSleep</code>", "On a Windows 10 / 11 PC, to leave its sleep settings alone (it must still stay on)"],
            ["<code>-NoSsh</code>", "If your IT team sets up OpenSSH Server itself. The panel can't connect until they do"]),
        p(f"Every download is checked before it is used. The installer makes five Windows services, the folder <code>{WB}</code>, and the server's secret keys (never shown). The panel's two locked accounts are made when you connect the first admin. You can run it again safely: it keeps your settings."),
        appusers(True))
def win_manual():
    return sec("Manual installation, part by part",
        p("Use this when a download is blocked, or when your IT team wants to bring the programs in itself. The installer uses the parts it finds in its <code>bin</code> folder and skips their download."),
        h3("1. OpenSSH Server"),
        cmd(WIN, "Get-WindowsCapability -Online -Name 'OpenSSH.Server*'\nAdd-WindowsCapability -Online -Name 'OpenSSH.Server~~~~0.0.1.0'\nSet-Service sshd -StartupType Automatic\nStart-Service sshd\nGet-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' | Select-Object Name, Enabled", "Windows Server 2025 already has it, so the second line changes nothing there. The rule should say <code>True</code>."),
        h3("2. The programs"),
        p("On a PC with internet, download these from their publishers, check them, copy them to the server and put them exactly here:"),
        table(["Program", "From", "Put it so that this file exists"],
            [f"Node.js {NODE} LTS, <code>win-x64.zip</code>", "[[https://nodejs.org/en/download|nodejs.org]]", f"<code>{WB}\\bin\\node\\node.exe</code>"],
            [f"Ollama <b>{OLLAMA}</b>, <code>ollama-windows-amd64.zip</code>", "[[https://github.com/ollama/ollama/releases|github.com/ollama/ollama/releases]]", f"<code>{WB}\\bin\\ollama\\ollama.exe</code>"],
            ["cloudflared, <code>cloudflared-windows-amd64.exe</code>", "[[https://github.com/cloudflare/cloudflared/releases|github.com/cloudflare/cloudflared/releases]]", f"<code>{WB}\\bin\\cloudflared\\cloudflared.exe</code>"]),
        cmd(WIN, f"Get-ChildItem {WB}\\bin\\node\\node.exe, {WB}\\bin\\ollama\\ollama.exe, {WB}\\bin\\cloudflared\\cloudflared.exe |\n    Get-AuthenticodeSignature | Select-Object Status, Path", "<code>Valid</code> three times."),
        h3("3. The rest"),
        p("Run the installer as described under <b>[[server-install|Install Ask My Model]]</b>. Add <code>-SkipModels</code> if <code>registry.ollama.ai</code> is blocked too."),
        h3("4. Settings by hand"),
        p("If you installed without the two IDs, put them in the settings file now. Change only <code>ASKMYMODEL_SERVICE_CLIENT_ID=</code> and <code>ASKMYMODEL_SERVICE_TENANT_ID=</code>:"),
        cmd(WIN, f"notepad {WB}\\config\\.env\nRestart-Service AskMyModel-AI"),
        h3("5. Check each part"),
        cmd(WIN, f"Get-Service AskMyModel-*, sshd\nInvoke-RestMethod http://127.0.0.1:3220/ping\n{WB}\\kit\\askmymodel-admin.cmd status", "<code>AskMyModel-AI</code>, <code>AskMyModel-Ollama</code>, <code>AskMyModel-Admin</code> and <code>sshd</code> running, and <code>ok : True</code>. The two tunnel services stay stopped until you switch an address on."))
def win_day():
    a = WB + "\\kit\\askmymodel-admin.cmd"
    return sec("Everyday commands at the server",
        p("Everything here can also be done with a button in the Server Panel. Use the commands when the panel can't connect. Run them in PowerShell as Administrator."),
        table(["To do this", "Command on the server"],
            ["See the status", f"<code>{a} status</code>"], ["The last 100 log lines", f"<code>{a} logs bridge 100</code>"],
            ["Restart the AI service", "<code>Restart-Service AskMyModel-AI</code>"], ["Restart the AI engine", "<code>Restart-Service AskMyModel-Ollama</code>"],
            ["Back up now", f"<code>{a} backup</code>"], ["Go back to the version before", f"<code>{a} rollback</code>"], ["All other actions", f"<code>{a} help</code>"]),
        h3("Switch on the daily backup (once)"),
        p("The installer doesn't schedule backups. This makes one every night at 02:15:"),
        cmd(WIN, f'schtasks /Create /TN "Ask My Model backup" /SC DAILY /ST 02:15 /RU SYSTEM /TR "{a} backup"\nschtasks /Run /TN "Ask My Model backup"\nGet-ChildItem {WB}\\backups', "a new file in the list after a few seconds."),
        note(f"Backups hold the server's secret keys and stay on the same server. If you copy them elsewhere, keep them encrypted. They also hold the panel's people, the approval keys and the tunnel token. To put one back: [[restore|Restore a backup]].", "warn"))
def win_update():
    return sec("Update, go back, remove",
        way("a", "from the panel (recommended)"),
        p("<b>Updates &gt; Install update...</b>, choose the new <b>Windows</b> kit file, type your approval password. The server checks the approval, makes a backup, switches, and goes back by itself if the new version doesn't answer."),
        way("m", "at the server, from the new kit's unpacked folder"),
        cmd(WIN, f"{WPS}.\\install.ps1 -Update -Base {WB}"),
        note("Do this only when nobody is updating from the panel at the same time.", "warn"),
        h3("Remove Ask My Model"),
        cmd(WIN, f"{WPS}{WB}\\kit\\uninstall.ps1", "the services and the panel's accounts are gone; the folder with your settings stays. With <code>-RemoveData</code> it deletes the folder too, after asking."))

# ------------------------------------------------------------------------------------------------ the address
def address(os_="both", client=False):
    tl = cmd(LX, "sudo askmymodel-admin use-temporary-address\nsudo /data/ask-my-model/kit/check.sh", "<code>public address: https://....trycloudflare.com</code>")
    tw = cmd(WIN, f"{WB}\\kit\\askmymodel-admin.cmd use-temporary-address", "<code>public address: https://....trycloudflare.com</code>")
    wl = "On a Linux server your web server is <b>Apache or Nginx</b>; on Windows it is <b>IIS</b> with Microsoft's free add-ons [[https://www.iis.net/downloads/microsoft/url-rewrite|URL Rewrite]] and [[https://www.iis.net/downloads/microsoft/application-request-routing|Application Request Routing]]." if os_ == "both" else "Your web server is <b>Apache or Nginx</b> on this server." if os_ == "linux" else "Your web server is <b>IIS</b> on this server, with Microsoft's free add-ons <b>[[https://www.iis.net/downloads/microsoft/url-rewrite|URL Rewrite]]</b> and <b>[[https://www.iis.net/downloads/microsoft/application-request-routing|Application Request Routing]]</b>."
    ws = (cmd(LX, "# your web server is Apache\nsudo askmymodel-admin web-settings https://<your address> apache\n\n# your web server is nginx\nsudo askmymodel-admin web-settings https://<your address> nginx") if os_ != "windows" else "") + (cmd(WIN, f"{WB}\\kit\\askmymodel-admin.cmd web-settings https://<your address>") if os_ != "linux" else "")
    return sec("Give the server its web address",
        p("The Ask My Model box runs in each person's browser, so the server needs one secure <b>https</b> address. Choose one:"),
        table(["Address", "Good for", "Needs"],
            ["<b>Temporary</b> (<code>....trycloudflare.com</code>)", "Trying it out today", "Nothing. It <b>changes</b> when the server or its tunnel restarts, and then every report [[change-address|needs the new address]]"],
            ["<b>Fixed, through Cloudflare</b>", "Real use, without opening a port", "Your domain's DNS in Cloudflare"],
            ["<b>Fixed, on your own web server</b>", "Real use, without Cloudflare", "A DNS record, a certificate, port 443 open to everyone who uses the reports"]),
        h3("Where you set it"),
        step("a-way", "Security, Web address.", ["<b>Security</b>", "Open this area. <b>Web address</b> is its first part"], ["<b>Change address...</b>", "Click it. The window below opens"], ["<b>Web address</b>", "The address in use now. Your reports need exactly this one"], ["<b>Kind of address</b>", "Temporary, or fixed. A temporary one is for trying it out"]),
        step("a-address", "The Change address window.", ["<b>Copy</b>", "Copies the address in use, for example to type it in a report"], ["<b>Temporary</b>", "Nothing to set up. It changes after every restart"], ["<b>Fixed, through Cloudflare</b>", "Asks for the address and the token from Cloudflare"], ["<b>Your own domain</b>", "Your own web server and certificate"], ["<b>Address</b>", "Type the address here, with <code>https://</code>"], ["<b>Show...</b>", "The DNS record and the web server settings, ready to copy for your IT"], ["<b>Switch to ...</b>", "The server checks the new address first. If it doesn't answer there, nothing changes"], w=600),
        h3("Temporary address"), way("a", "in the panel: <b>Security &gt; Change address... &gt; Temporary &gt; Switch to temporary</b>"), way("m", "at the server"), (tl if os_ != "windows" else "") + (tw if os_ != "linux" else ""),
        h3("Fixed address through Cloudflare"),
        ol("In the [[https://dash.cloudflare.com|Cloudflare dashboard]] open <b>Networking &gt; Tunnels &gt; Create a tunnel</b> (in some accounts: <b>Zero Trust &gt; Networks &gt; Tunnels</b>) and give it a name, for example <code>ask-my-model</code>.",
           "<span id=\"x-token\"></span>Choose Debian, 64-bit. Cloudflare shows the <b>tunnel token</b> here. <b>Don't run the command it shows.</b> Copy only the long code after <code>service install</code>. That is the token: treat it like a password. (Do the same for a Windows server; the panel only needs the code.)",
           "<b>Routes &gt; Add route &gt; Published application</b> (or <b>Public hostname</b>): your subdomain, for example <code>ai</code>, your domain, and as service <code>http://127.0.0.1:3220</code>.",
           "Don't put a Cloudflare Access login in front of it: the box can't pass it. The Microsoft sign-in protects Ask My Model.",
           "In the Server Panel: <b>Change address... &gt; Fixed, through Cloudflare</b>. Type the address, paste the token, <b>Save</b>, then <b>Switch to fixed</b>. The server first checks that the address reaches it; if not, nothing changes."),
        h3("Fixed address on your own web server"),
        p(wl + " Get the exact settings for your address in the panel (<b>Change address... &gt; Your own domain</b>, then <b>Show...</b> beside <b>Settings for your IT</b>) or at the server:"), ws,
        ol("DNS: an <b>A record</b> for the name, pointing to the server's public address.", "Certificate: one that covers the name, installed on the web server.", "Firewall: port 443 open to everyone who uses the reports, also from home. Port 3220 stays closed.",
           "In the panel: <b>Change address...</b>, type it under <b>Your own domain</b>, then <b>Switch to your domain</b>."),
        h3("Check it from any PC"),
        cmd(ANY, "Invoke-RestMethod https://<your address>/ping", "<code>ok : True</code> and the version."))

# ------------------------------------------------------------------------------------------------ the panel
def panel_install(client):
    src = "Take the setup file from this kit" if client else r"Take it from <code>C:\AskMyModel\Server-Panel\Releases</code>"
    return sec("Install the Server Panel on your PC",
        p("The panel is a small Windows program for the people who <b>look after</b> the server. People who only ask questions in Power BI don't need it. It installs for your own Windows account and needs no administrator rights."),
        h3("First: Windows' OpenSSH Client"),
        p("Most Windows 10 / 11 PCs already have it. Check:"),
        cmd(PC, "ssh -V", "a line that starts with <code>OpenSSH_for_Windows</code>. If not: <b>Settings &gt; System &gt; Optional features &gt; Add a feature &gt; OpenSSH Client</b>."),
        way("m", "with the setup window"),
        ol(f"{src}: <code>{SETUP}</code>. Double-click it.",
           "Windows may say <b>Windows protected your PC</b>, because the file has no paid code-signing certificate. Compare its checksum first (below), then click <b>More info &gt; Run anyway</b>.",
           "Click <b>Next</b> and <b>Finish</b>. It opens by itself; later you find <b>Ask My Model Server Panel</b> in the Start menu."),
        cmd(PC, f"Get-FileHash .\\{SETUP}", "the same code as on the <code>Setup.exe</code> line of <code>SHA256SUMS.txt</code> (capital or small letters don't matter)."),
        way("a", "without any window (for IT, run as the person who will use it)"),
        cmd(PC, f"Start-Process .\\{SETUP} -ArgumentList '/S' -Wait"),
        p("A newer version installs the same way, over the old one. Close the panel first. Your servers and keys are kept. The panel's own guide opens with the <b>Guide</b> button or <b>F1</b>, and from the Start menu."),
        img("first-open", "The panel the first time: click Add a server.", 640))
def panel_first(client, os_="both"):
    lx = (p("<b>Linux server.</b> Sign in to the server (PuTTY or <code>ssh</code>), paste the command and press <kbd>Enter</kbd>. It looks like this, with your key in it:") + cmd(LX, "f=$(mktemp) && echo 'ssh-ed25519 ...' > \"$f\" && sudo /data/ask-my-model/kit/panel-access.sh --key \"$f\" --name <your name> --from <your office's public IP>; rm -f \"$f\"", "<code>panel key set</code> and a line with <code>SHA256:...</code>. That is the server's fingerprint: copy it.")) if os_ != "windows" else ""
    wn = (p("<b>Windows server.</b> At the server, open PowerShell as Administrator, paste the command and press <kbd>Enter</kbd>. It looks like this, with your key in it:") + cmd(WIN, f"$f = \"$env:TEMP\\askmymodel-panel.pub\"; Set-Content -LiteralPath $f 'ssh-ed25519 ...'; {WPS}{WB}\\kit\\panel-access.ps1 -Key $f -Name <your name> -From '<your office's public IP>'; Remove-Item -LiteralPath $f", "a line with <code>SHA256:...</code>. That is the server's fingerprint: copy it.")) if os_ != "linux" else ""
    anyv = "<code>--any-address</code>" if os_ == "linux" else "<code>-AnyAddress</code>" if os_ == "windows" else "<code>--any-address</code> (Linux) or <code>-AnyAddress</code> (Windows)"
    return sec("Connect the panel: the first admin",
        p("The first admin is authorized once, with a setup command on the server. All other users are added in the panel." + ("" if os_ == "both" else " The panel must be installed on your PC first: [[panel-install|Install the Server Panel on your PC]].")),
        flow(("In the panel", "Select First admin and copy the setup command"), ("At the server", "Run the setup command"), ("In the panel", "Paste the fingerprint and connect"), ("In the panel", "Set your approval password")),
        h3("1. Add the server"),
        ol("Click <b>Add a server</b> (later: the plus beside <b>Servers</b> on Home).", "<b>Your role</b> Choose <b>First admin (new server)</b>. The window then shows the steps for this role.", "Step 1, <b>Server details</b> <b>Name</b>: anything you like. <b>Address</b>: the server's name or IP. <b>Server type</b>: Linux or Windows. The ports are right as they are (22 and 3220); a click on <b>Advanced settings</b> shows them.", "Step 2, <b>Authorize this PC</b>: check your name, type your office's public address if you know it, and click <b>Copy command</b>. Leave the window open."),
        step("a-server", "Add a server, for the first admin.", ["<b>Your role</b>", "<b>First admin</b>: the server is new, or nobody can sign in to it any more. The two others are for people whom an admin adds"], ["<b>Name</b>", "Your own name for the server"], ["<b>Address</b>", "The server's name or IP address, from your IT"], ["<b>Server type</b>", "Linux or Windows. The command follows it"], ["<b>Admin name</b>", "Small letters, for example <code>it.admin</code>. The other admins see it"], ["<b>Allowed IP address (optional)</b>", "Optional. With it, the panel can connect only from there"], ["<b>Copy command</b>", "Makes your key and copies the command with it. It holds no secret"], ["<b>Server fingerprint</b>", "Paste it here after step 2 below"], ["<b>Connect</b>", "Click it last. The panel connects"], w=580),
        h3("2. Run the setup command"), lx, wn,
        p(f"Your office's public IP is what <b>[[https://www.whatismyip.com|whatismyip.com]]</b> shows from the office. When you leave the field empty, the command says {anyv}: the key is still needed, but anyone can try to connect. When you have an approval password on this PC already, the command brings that key along, too, and step 4 is done with it."),
        h3("3. Connect"),
        ol("Step 3, <b>Verify the server</b> Paste the server's <b>fingerprint</b>, the text that starts with <code>SHA256:</code>. It is a short check of the server's own key and proves the panel talks to your server and no other.", "Click <b>Connect</b>. The panel connects and Home fills in."),
        h3("4. Set your approval password"),
        step("a-keypage", "Where the approval key is.", ["<b>Security</b>", "Open this area"], ["<b>Approval key</b>", "Open this part"], ["<b>Approval key...</b>", "Click it. The first time, click <b>Set up...</b> in the window that opens"], ["<b>Trusted by the server</b>", "It must say this at the end"]),
        ol("<b>Security &gt; Approval key &gt; Approval key... &gt; Set up...</b>", "Choose a password of at least 10 characters and type it twice. It is asked before every change that could disturb people or the server, and is <b>not stored anywhere</b>, so remember it.", "Click <b>Register</b> beside the server's name (only the first admin, once).", "Click <b>Save...</b> beside <b>Key file</b>, and keep the file. It isn't secret, and you need it if this PC breaks."),
        step("a-approval", "The approval key window after the key is made.", ["<b>Copy</b>", "The key's fingerprint, to compare it by phone. Not secret"], ["<b>Register</b>", "Gives your key to this server. Only the first admin, once"], ["<b>Change...</b>", "Another password for the same key"], ["<b>Save...</b>", "Saves the public half as a file. Keep it: you need it if this PC breaks"], ["<b>Replace...</b>", "When somebody else knows your password. It asks for the old one"], w=600))
def panel_people():
    return sec("Add more people to the panel",
        table(["Access", "Can do"], ["<b>Viewer</b>", "Look at everything: health, who uses the AI, the logs of the AI service and the AI engine. The server refuses any change"], ["<b>Admin</b>", "Everything, each with their own approval password"]),
        flow(("Admin", "Sends the server's details"), ("New person", "Installs the panel, generates a key, sends an access request"), ("Admin", "Adds them and approves"), ("New person", "Pastes the fingerprint and connects")),
        step("a-peoplepage", "People: who is signed in to the question box now.", ["<b>People</b>", "Open this area"], ["<b>Active users</b>", "The people who ask questions in Power BI"], ["<b>Admins and viewers</b>", "The people who may use this panel: the next picture"], ["<b>A person in the list</b>", "Click one to select them"], ["<b>Sign out selected...</b>", "Shows when a person is selected. Signs only this person out of the question box"], ["<b>Actions</b>", "<b>Sign everyone out of the AI</b>: everyone who asks questions signs in again. For the panel nothing changes"]),
        ol("<b>Admin:</b> <b>People &gt; Admins and viewers &gt; Actions &gt; Copy the server's details</b>. Send them that text with the setup file.",
           "<b>New person:</b> installs the panel, clicks <b>Add a server</b> and fills in the details. For <b>Admin</b> access, first set an approval password (<b>Security &gt; Approval key &gt; Approval key... &gt; Set up...</b>). A viewer doesn't need one.",
           "<span id=\"x-request\"></span><b>New person:</b> chooses <b>Admin (request access)</b> or <b>Viewer</b> under <b>Your role</b>, clicks <b>Generate key</b>, then <b>Copy</b> beside <b>Access request</b>, and sends that text to the admin by Teams or e-mail. It holds no secret.",
           "<b>Admin:</b> <b>People &gt; Admins and viewers &gt; Add a person...</b>, pastes the text and checks the name and access. Ask the person to read you the key's fingerprint from their panel and compare it. Then type your approval password.",
           "<b>New person:</b> pastes the server's fingerprint and clicks <b>Connect</b>. Done."),
        step("a-people", "People: who may use this panel.", ["<b>Admins and viewers</b>", "Open this part"], ["<b>Add a person...</b>", "Paste the access request that the new person sent you"], ["<b>A person</b>", "Click one: their details open on the right"], ["<b>Remove...</b>", "They lose access at once. The last admin can't be removed"], ["<b>Actions</b>", "<b>Copy the server's details</b>: the text a new person needs to fill in <b>Add a server</b>"]),
        table(["Also here", "How"],
            ["Remove a person", "<b>People &gt; Admins and viewers</b>: click them, then <b>Remove...</b>, approve. They lose access at once. The last admin can't be removed"],
            ["Someone has a new PC", "They make a new key on the new PC and send a new access request. Remove the old entry"],
            ["Someone else knows the approval password", "<b>Approval key... &gt; New key &gt; Replace...</b> (it asks for the old password), then <b>Key file &gt; Save...</b>, then give that file to the server with the command under <b>[[locked-out|Locked out]]</b>"], ["An admin forgot the approval password", "<b>Replace...</b> can't help: it asks for the old one. Follow <b>[[locked-out|Locked out]]</b>"]))
def panel_lost():
    return sec("Locked out: lost PC, key or password",
        p("Someone who can sign in to the server itself can always let an admin back in. On the same PC: the three dots beside <b>Refresh</b>, <b>Settings...</b>. On a new PC: <b>Add a server</b>, and fill in the server. Then choose <b>First admin (new server)</b> under <b>Your role</b> (on the same PC also click <b>New key...</b>), type the name you had on that server, click <b>Copy command</b>, and [[panel-first/at-firstadmin|run it at the server]]. The window is explained with numbers under [[panel-first/at-addserver|Connect the first admin]]."),
        p("<span id=\"x-forgotten\"></span><b>Forgotten approval password?</b> It can't be read back, and the panel makes a new one only for someone who knows the old one. Start again on this PC: close the panel, give the panel's own settings file another name, open the panel, and set a new password under <b>Security &gt; Approval key &gt; Approval key... &gt; Set up...</b> The list of servers stays:"),
        cmd(PC, 'Rename-Item "$env:LOCALAPPDATA\\Ask-My-Model-ServerPanel\\config\\servers\\panel.txt" panel-old.txt'),
        p("A new approval key must be given to each server. Click <b>Key file &gt; Save...</b>, copy the file to the server and run:"),
        cmd(LX, "sudo /data/ask-my-model/kit/panel-access.sh --kit-key /tmp/<approval key file>.pub --name <your name>"),
        cmd(WIN, f"{WPS}{WB}\\kit\\panel-access.ps1 -KitKey C:\\<folder>\\<approval key file>.pub -Name <your name>"),
        p("To take all panel access away at once:"),
        cmd(LX, "sudo /data/ask-my-model/kit/panel-access.sh --remove"),
        cmd(WIN, f"{WPS}{WB}\\kit\\panel-access.ps1 -Remove"))
def panel_daily(home=True):
    return sec("Use the panel every day",
        step("a-home", "Home, when everything works, with one part opened.", ["<b>Refresh</b>", "The round arrow at the top right. It reads the state now. F5 does the same"], ["<b>Manual / Live</b>", "Live reads the state by itself, every 30 seconds while the panel is in front"], ["<b>The sentence at the top</b>", "Green: nothing to do. Red or orange: the list of things to do is below it"], ["<b>The numbers</b>", "Questions today, who is signed in, how fast the answers are, the last backup"], ["<b>Components</b>", "A red light shows the part that doesn't work. Click a part to open it"], ["<b>The details</b>", "What else is known about it, and its buttons"], ["<b>Resource usage</b>", "Teal is Ask My Model, violet is everything else on the server, grey is free. Click a ring to see what its part is made of"]) +
        step("a-todo", "Home, when something needs you.", ["<b>How many things</b>", "Red ones first"], ["<b>What is wrong</b>", "In one sentence, with the way to repair it"], ["<b>The button</b>", "Repairs it, or opens the right window"]) if home else img("updates-page", "Updates, Version.", 680),
        table(["When", "Do this"],
            ["Every day", "Open the panel and click <b>Refresh</b> (or F5). The sentence at the top says how it is. Work through the <b>recommended actions</b> from the top, red ones first"],
            ["Every week", "<b>Updates &gt; Backups</b>: is [[backup|the last backup]] recent? <b>Activity &gt; Usage</b>: is it being used, do questions fail?"],
            ["When a new version arrives", "<b>Updates &gt; Install update...</b>. <b>Updates &gt; Actions &gt; Roll back</b> undoes it. If the connection drops during an update, look at the version under <b>Updates</b> first; if it is still the old one, install the update again"],
            ["When something is wrong", "<b>Activity &gt; Logs</b>: set <b>Show</b> to <b>Everything</b>, <b>Load</b>, then <b>Save...</b> and [[get-help|send that file to your support contact]]. It holds sign-in names, never question text or passwords"]))

# ------------------------------------------------------------------------------------------------ the visual
def visual(client):
    rel = "the <code>.pbiviz</code> file from the panel" if client else r"<code>C:\AskMyModel\Visual\Releases</code>"
    man_a = "" if client else way("m", "without the panel") + cmd(PC, "cd C:\\AskMyModel\\Visual\\Source\nnode stamp-visual.js --url https://<your address>", "the name of a new file in the <code>stamped</code> folder. Each run gets a higher version number. (<code>stamp-visual.cmd</code> by double-click does the same with the address in the AI service's settings on this PC.)")
    return [sec("Choose the visual",
        p("There are two Ask My Model visuals. Both work with every Ask My Model server. Only one thing is different: where the server's address stands."),
        table(["", "Ask My Model (Service)", "Ask My Model"],
            ["The server's address", "<b>Built into</b> the file", "<b>Typed</b> in the report"], ["The file", "Made for your address with <b>Prepare visual</b>", "One file for every server"],
            ["When the address changes", "Prepare it again, import it into every report", "Type the new address in every report"],
            ["It may call", "Only your server's address", "Any https address, so only report editors should be able to change it"], ["Good for", "A fixed address, the tightest security", "Several servers, or an address that still changes"]),
        h3("Tell the panel which one you use"), p("In the panel: <b>Reports &gt; Visual for Power BI &gt; Actions &gt; Visual type...</b>"),
        step("s-type", "Which visual your reports use.", ["<b>The address is built in</b>", "Choose this for <b>Ask My Model (Service)</b>. In the report you only paste the report's link"],
            ["<b>The address is typed</b>", "Choose this for <b>Ask My Model</b>. In the report you type the server's address and paste the report's link"], ["<b>Save</b>", "Keeps your choice. The panel then shows the right buttons"], w=640)),
    sec("Get the visual file",
        p("Open the page in the panel. The numbers are the order of the clicks."),
        step("s-reports", "Reports, Visual for Power BI.", ["<b>Reports</b>", "Open this area"], ["<b>Visual for Power BI</b>", "Open this part"], ["<b>Actions</b>", "<b>Visual type...</b>, only the first time: [[visual-choose|choose the visual]]. <b>Visual folder</b> opens the files again, any time later"], ["<b>Prepare visual</b>", "Makes the file. After you choose the visual with the typed address, <b>Visual address</b> stands here instead"]),
        h3("Ask My Model (Service): Prepare visual"), p("It takes a few seconds. The file is kept on your PC, never on the server."),
        step("s-ready", "The visual is ready.", ["<b>The file's name</b>", "This is the file you import. The address of your server is inside it"], ["<b>Open the folder</b>", "Shows the file. Next: [[visual-import|import it into a report]]"], w=500), man_a,
        h3("Ask My Model: Visual address"),
        step("s-address", "The server's address, to copy.", ["<b>The server's address</b>", "You type this address in the report later"], ["<b>Copy</b>", "Copies the address"], ["<b>Save the visual file...</b>", "Saves the file you import"], w=600),
        "" if client else p(f"Or take the file from {rel}: its name begins with <code>askMyModelQnA</code>. (The other file there has no address in it: the panel makes the finished visual from it. Don't import it as it is.)")),
    sec("Import it into a report",
        h3("1. Allow visuals from a file"), p("In Power BI Desktop, <b>each time you open it</b>: <b>File &gt; Options and settings &gt; Options</b>, or the gear at the top right."),
        step("s-dev", "The options of Power BI Desktop.", ["<b>Current file &gt; Report settings</b>", "Click it. It is the last line on the left, not the one under <b>Global</b>"], ["<b>Develop a visual</b>", "Scroll down and tick the box below it. Some versions call it <b>Turn on developer mode for this session</b>"], ["<b>OK</b>", "Saves it"]),
        h3("2. Import the file"), p("Open the report. The list of visuals stands in the pane <b>Build</b>. Older versions call this pane <b>Visualizations</b>."),
        step("s-menu", "The menu under the three dots.", ["<b>The three dots</b>", "Click them, at the end of the list of visuals"], ["<b>[[https://learn.microsoft.com/en-us/power-bi/developer/visuals/import-visual|Import a visual from a file]]</b>", "Click it, choose the <code>.pbiviz</code> file and click <b>Open</b>. If Power BI warns about custom visuals first, click <b>Import</b>"], w=440),
        h3("3. Put it on a page"),
        step("s-icon", "The new Ask My Model icon.", ["<b>The Ask My Model icon</b>", "Click it: the question box appears on the page. This picture has both visuals; you see one"], w=440),
        ul("Give the box about <b>640 pixels of width</b> (half of a normal page) or more. In a smaller box, words at the top give way to icons, and nothing is cut off.", "An older Ask My Model visual of the same kind is replaced on every page and keeps its settings."),
        h3("Or in the browser"),
        ol("In <b>[[https://app.powerbi.com|app.powerbi.com]]</b> open <b>Settings &gt; Developer</b> and switch on <b>Power BI Developer mode</b> (it stays on).", "Open the report, <b>Edit</b>, then import the file the same way. <b>Save</b>."),
        p("Next: [[visual-connect|connect it to its report]]. Without that the box can't answer.")),
    sec("Connect the visual to its report",
        p("The box must know which report it is in. You tell it with the <b>Report link</b>: the report's address in the browser. The visual with the typed address needs the <b>Server address</b>, too."),
        h3("1. Publish the report"), p("The report has an address only after it was published. In Power BI Desktop the button stands on the first tab, on the right side:"),
        step("s-publish", "Publish in Power BI Desktop.", ["<b>Publish</b>", "Click it, choose the workspace and wait until it is done"], w=432),
        h3("2. Copy the report's address"),
        ol("Open <b>[[https://app.powerbi.com|app.powerbi.com]]</b>, then the workspace, then the report.", "Click into the address bar at the top of the browser and copy the whole address."),
        table(["The address", "Is it right?"], ["<code>https://app.powerbi.com/groups/.../reports/...</code>", "<b>Yes.</b> This is the Report link"], ["An address from <b>Share</b>, or of a dashboard or an app", "<b>No.</b> The box says <b>Report link invalid</b>. Open the report from its workspace"]),
        h3("3. Open the visual's settings"), p("Back in Power BI Desktop:"),
        step("s-format", "Select the box, then open Format.", ["<b>The Ask My Model box</b>", "Click it once. A frame with small circles around it shows that it is selected"], ["<b>The Format button</b>", "Click the brush on the right edge. In older versions it stands under <b>Visualizations</b>"]),
        p("Now do <b>4a or 4b</b>. In 4a the visual has the server's address inside, in 4b you type it. Look at the part below <b>Title</b>: when it is called <b>Report link</b>, it is 4a; when it is called <b>Connection</b>, it is 4b."),
        h3("4a. Ask My Model (Service): paste the Report link"),
        step("s-link", "Where the Report link goes.", ["<b>Report link</b>", "Click the word to open this part"], ["<b>The field Report link</b>", "Click into it, delete what stands there, paste the address with <b>Ctrl+V</b> and press <b>Enter</b>"], w=340),
        p("The server's address is already inside this visual, so you type nothing else. Until the link is there, the box itself reminds you:"),
        step("s-missing", "The reminder in the box.", ["<b>Report link missing</b>", "This line goes away when the link is right"], w=660),
        h3("4b. Ask My Model: type the Server address, paste the Report link"),
        step("s-server", "Where the Server address and the Report link go.", ["<b>Connection</b>", "Click the word to open this part"], ["<b>Server address</b>", "Your server's address, for example <code>https://ai.company.com</code>. Copy it in the panel: <b>Reports &gt; Visual for Power BI &gt; Visual address &gt; Copy</b>. No path after the name. Press <b>Enter</b>"], ["<b>Report link</b>", "Paste the report's address from step 2 and press <b>Enter</b>"], w=326),
        h3("5. Save and publish again"),
        ol("Do steps 3 and 4 for the box on <b>every page</b> that has one.", "<b>Save</b>, then <b>Publish</b> once more and replace the report."),
        note("Do it in the Desktop file, as shown. If you change it only in the browser (<b>Edit</b>, the same <b>Format</b> settings, <b>Save</b>), the next publish from Desktop overwrites it."),
        note("The same report published to two workspaces (test and live) has two addresses. Each copy needs its own Report link.", "warn"),
        p("Optional: put a main measure, for example Sales, in the visual's field <b>This report</b>. Colours, texts and suggested questions are under <b>Format</b>, too.")),
    sec("Check it",
        p("Open the published report in the browser as a normal viewer."),
        step("s-signin", "First: sign in.", ["<b>Sign in with Microsoft</b>", "Click it and follow the three steps in the box. [[sign-in|The user guide shows how]]"], w=520),
        step("s-answer", "Then: ask.", ["<b>Your question</b>", "Ask for one figure that stands on the report's page, for example <b>total sales last month</b>"], ["<b>Understood as</b>", "Is it the figure and the period you meant?"], ["<b>The number</b>", "Compare it with the same figure on the report's page. Clear the page's filters first"], w=640),
        h3("When the box shows a message instead"),
        table(["The box says", "What to do"],
            ["Report link missing / invalid", "[[visual-connect/at-reportlink|Paste the report's address]] under Format"], ["No server address built in", "This is the unprepared file: use the one from <b>[[visual-get/at-prepare|Prepare visual]]</b>"],
            ["Server address missing / invalid", "Type only <code>https://...</code>, with no path after the name"], ["Report access denied", "The person needs [[report-access|access to the report and <b>Build</b> on its model]]"],
            ["Can't reach the Ask My Model server", "The [[change-address|address changed]] or the server is down: on Home in the panel, a red light shows the part that doesn't work"], ["Nothing: an empty box or a custom-visual message", "A [[tenant|Power BI admin setting]] blocks the visual"]))]

# ------------------------------------------------------------------------------------------------ end users, tests, trouble
def ask():
    TELLS = ("What it is", "What it tells you")
    return [sec("Sign in once",
        p("Open your report in Power BI, in a web browser. You sign in once, then ask as often as you like."),
        h3("1. Start"),
        step("s-signin", "The box before you sign in.", ["<b>Sign in with Microsoft</b>", "Click it. A short code appears"], w=520),
        h3("2. Enter the code"),
        step("u-code", "The three steps in the box.", ["<b>Open sign-in page</b>", "Click it. Microsoft's page opens in a new tab"], ["<b>The code</b>", "Click <b>Copy code</b> and paste it on Microsoft's page"],
            ["<b>Your work account</b>", "Sign in on Microsoft's page with your work account. You never type your password in the box"], ["<b>Waiting for you to sign in...</b>", "Go back to the report. The box goes on by itself, and you can ask"], w=640),
        p("The sign-in lasts while you move between pages and reports. It ends after 12 hours without an open report or a question, after 24 hours in all, or when you sign out."),
        note("Only enter a code that you just asked for yourself in your own report. If anyone sends you a code by e-mail, chat or phone, don't use it and tell your IT team.", "stop"),
        h3("3. Sign out on a shared PC"),
        step("u-signout", "Your account.", ["<b>Your initials</b>", "Click them, at the top right"], ["<b>Sign out</b>", "Click it. The box is emptied, so nobody else sees your answers"], w=640)),
    sec("Ask a question",
        p("Type it the way you would say it. English works best; common Hindi and Hinglish questions and typing mistakes are understood too."),
        h3("1. Ask"),
        step("u-ask", "The box, ready for your question.", ["<b>The question line</b>", "Click into it and type, for example <i>top 10 customers by sales this year</i>. Say the period and the name: the box doesn't see the page's filters and slicers"], ["<b>The send button</b>", "Click it, or press <b>Enter</b>"], ["<b>Suggestions</b>", "Or click a ready question"], w=720),
        h3("2. Wait a moment"),
        step("u-wait", "It is working.", ["<b>Your question</b>", "It stays above its answer"], ["<b>The bar</b>", "What it is doing, and how long that usually takes. Simple questions take a second or two"], ["<b>Stop</b>", "Click it when you want to ask something else"], w=560),
        h3("3. Check how it was read"),
        step("u-understood", "Understood as.", ["<b>Understood as</b>", "The figure, the list and the period it used. One is wrong? Click it"], ["<b>Instead</b>", "Click the right one: you get a new answer"], ["<b>The answer</b>", "Now read the number"], w=760),
        h3("4. Go on from the answer"),
        table(["You want", "Type"], ["Another split", "<b>by area</b>"], ["Only a part", "<b>only Riyadh</b>, <b>top 5</b>"], ["A comparison", "<b>vs last month</b>"], ["To correct it", "<b>I asked for sales, not litres</b>, or <b>by route, not by area</b>. The rest stays"], ["To start fresh", "Click the pencil at the top: <b>New chat</b>"]),
        h3("What you can ask"),
        table(["You want", "Ask"], ["One number", "total sales last month"], ["A list", "top 10 customers by sales this year"], ["A split", "sales by route in September"], ["A trend", "sales trend last six months"], ["Years side by side", "sales by year and month"], ["A chart of your choice", "sales by month by area as a column chart"], ["A comparison", "sales this month vs last month"], ["A condition", "routes with wastage above 3%"], ["One up, the other down", "items where sales value grew but volume fell"], ["An explanation", "why did sales drop last week?"], ["A table", "sales by customer this month as a table"], ["What it can do", "what can you do"]),
        p("Ask for a <b>table</b> without saying what goes in it, and it asks you back: pick one of the choices. It never opens a raw table of the database.")),
    sec("Read an answer",
        step("u-answer", "An answer, part by part.", ["<b>Understood as</b>", "The figure, how it is split and the period"], ["<b>The answer in words</b>", "The main result. <b>so far (up to ...)</b> means that the month or year is still running; the next line gives the full months"],
            ["<b>Chart, List</b>", "The same numbers as a picture or as a table"], ["<b>The dashed part</b>", "The month that is not complete yet. It is not a real drop"], ["<b>Explain</b>", "What the number was worked out from"], ["<b>The five buttons</b>", "Right, wrong, pin the question, copy the answer, e-mail it"], w=700, head=TELLS),
        h3("Arrows and their colours"),
        step("u-arrows", "Changes between two periods.", ["<b>The two periods</b>", "What is compared. Both stop on the same day"], [f"<b>Red {questions.BAD(questions.DOWN)}</b>", "Sales fell: that is bad, so it is red"], [f"<b>Red {questions.BAD(questions.UP)}</b>", "Returns rose: that is bad too, so it is red"], w=700, head=TELLS),
        p(f"<b>Green is good, red is bad</b>, whatever the direction: sales {questions.GOOD(questions.UP)}, returns and wastage {questions.GOOD(questions.DOWN)}."),
        note("Read a <b>Note</b> under the answer before you use the number. It says which word was read differently, or not used.")),
    sec("Good to know",
        ul("You see only the data you are allowed to see in the report.", "Every number comes from Power BI. The AI only works out what you are asking.", "Answers are as fresh as the report: its last refresh.", "Simple questions take a second or two. A question the AI has to think about can take 10 to 30 seconds, more when several people ask at once.",
           "People's phone numbers, e-mails and addresses are not shown.", "It shows what has happened. It makes no forecasts, sends no alerts and changes nothing in the report.", "AI can misread a question. For an important decision, check the number on the report's page.")),
    sec("If something doesn't work",
        h3("It didn't understand you"),
        step("u-nomatch", "It found no figure for your words.", ["<b>The message</b>", "It says what it needs: a figure, and how to split it"], ["<b>Did you mean</b>", "Click one of these, or ask again with the words of the report"], ["<b>Try again</b>", "Asks the same question once more"], w=700),
        h3("The number looks wrong"),
        ol("Read <b>Understood as</b>: is it the right figure and the right period? If not, click it and choose.", "Compare with the report's page <b>without its filters</b>: the box doesn't see them.", "Still wrong? Report it:"),
        step("u-wrong", "Report a wrong answer.", ["<b>Thumbs down</b>", "Click it, above the answer. It says <b>Noted</b>"], ["<b>What went wrong?</b>", "Click the reason. Then send a screenshot and the time to your Ask My Model admin"], w=700),
        h3("Other messages"),
        table(["You see", "Do this"], ["Authentication required", "Sign in again with a new code"], ["Report access denied", "Ask the report's owner for access and <b>Build</b> permission; it can take up to 30 minutes"], ["The AI is busy", "Wait a few seconds and ask again"], ["... was not found", "Use the name the report uses, or pick one of the suggestions"], ["Need admin approval", "Tell your IT team: the Ask My Model app needs admin consent"], ["Anything else", "Send a screenshot and the time to your Ask My Model admin"]))]
def golive():
    return sec("Test before you go live",
        '<ul class="tick">' + "".join(f"<li>{x}</li>" for x in [
            "Home in the panel says <b>All systems operational</b>, or has only orange recommendations, no red ones", "<code>Invoke-RestMethod https://&lt;your address&gt;/ping</code> answers from outside the office, for example from a phone's internet",
            "A normal viewer (not a workspace admin) can sign in and get an answer", "The server uses your users' [[server-zone|time zone]], so <i>today</i> is their today", "Five known numbers match the report's pages", "<b>Two viewers in different security roles</b> ask the same question and each sees only their own data ([[proof/proof-4|measured, for as many people as you like]])",
            "Someone without access to the report is refused", "The server was restarted once; everything came back, and the address still works", "The [[backup/at-everynight|daily backup]] is on and a backup file exists. A copy is in another place", "On a Windows server: <code>check.ps1</code> ends with <code>0 wrong</code>, also after a restart of Windows", "There are at least [[panel-people|two panel admins]]", "Ports 3220 and 11434 are closed from outside",
            "[[models/at-licence|The AI model's licence]] fits: <b>AI &gt; Models and cloud</b> shows which one is in use"]) + "</ul>\n")
def licence():
    return sec("The AI model's licence",
        p("The standard model is <b>qwen3:4b-instruct</b>. Its licence, <b>[[https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507|Apache 2.0]]</b>, allows business use. The search model <b>nomic-embed-text</b> has the same licence."),
        p("A second model, <b>qwen2.5:3b-instruct</b>, can be chosen in the panel. Its licence, the <b>[[https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/blob/main/LICENSE|Qwen Research License]]</b>, is for research and evaluation only: don't use it for everyday business. With a <b>[[ai-settings|cloud AI]]</b> the provider's terms and costs apply."),
        note("This is information, not legal advice. Let your own legal team confirm.", "note"))
def trouble(os_="both"):
    r = [["The panel says <b>OpenSSH Client is not installed</b>", "Settings &gt; System &gt; Optional features &gt; OpenSSH Client"],
         ["The panel can't connect (timed out)", "Port 22 is blocked, or the server is off. Test with <code>Test-NetConnection &lt;server&gt; -Port 22</code>. Open it for your address only"],
         ["The panel's key is refused", "The key isn't on the server, or you connect from an address that isn't allowed: run [[panel-first/at-firstadmin|the first-admin command]] again with the right address"],
         ["The fingerprint doesn't match", "Don't go on. Read it again at the server; if it is really different, ask IT whether the server was replaced"],
         ["Sign-in fails after the code", "[[entra/x-public|Allow public client flows]] is off, the tenant ID is wrong, or a Conditional Access policy blocks the code sign-in"],
         ["Need admin approval", "[[entra/x-consent|Grant admin consent]] for the app in Entra"],
         ["Every question fails, sign-in works", "The [[tenant/x-execute|Execute Queries setting]] in Power BI is off for these people"],
         ["Answers stop after a restart", "A temporary address changed: panel &gt; <b>Change address... &gt; Temporary</b>, <b>Use it</b> beside the new address, then [[change-address|update the visual]]. Move to a [[address|fixed address]]"],
         ["[[slow|Answers are slow]]", "Look at the rings on Home: teal is Ask My Model, violet is everything else on the server. More CPU cores or a [[ai-settings/at-cloudai|cloud AI]] help most"]]
    if os_ != "windows": r += [["Installer: <code>/data is not mounted</code>", "[[server-disk|Prepare the data disk]]"], ["Installer: <code>port 3220 is used by another program</code>", "The message names the program: stop it or ask IT"]]
    if os_ != "linux": r += [["Installer: <code>running scripts is disabled</code>", "Start it with <code>powershell -ExecutionPolicy Bypass -File ...</code>, as shown"], ["Installer: <code>less than 15 GB free</code> (Windows) or <code>less than 10 GB free on /data</code> (Linux)", "Free space. On Windows you can also use another drive with <code>-Base</code>"]]
    return sec("Problems and fixes", table(["What you see", "What to do"], *r))
