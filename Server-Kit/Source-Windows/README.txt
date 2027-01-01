Ask My Model - server kit for WINDOWS
=====================================
For Windows Server 2019 / 2022 / 2025, or a Windows 10 / 11 PC (64-bit, version 1809 or newer) that stays on.
The same Ask My Model as the Linux kit: the same AI service, the same AI models, the same Server Panel.
Needs: 8 GB of memory or more (16 GB recommended), 15 GB free disk, internet access for the first install.

WHAT GETS INSTALLED
  C:\AskMyModel-Server (or the folder you choose; a path without spaces)
    bin\        Node.js 26 LTS, Ollama (the AI engine), cloudflared (the Cloudflare tunnel), AskMyModel-Host.exe
    current\    the AI service in use (releases\ keeps the newest 3: this one and two earlier ones)
    config\     .env: settings and access keys (SECRET: administrators and the AI service only)
    secure\     the Server Panel's people, the trusted approval key, the tunnel token, the action log
                (administrators only)
    models\  state\  logs\  ollama-models\  backups\
  Windows services (each with its own Windows account and no password; only AskMyModel-Admin runs as SYSTEM)
    AskMyModel-AI            the AI service, on 127.0.0.1:3220 only
    AskMyModel-Ollama        the AI engine, on 127.0.0.1:11434 only
    AskMyModel-QuickTunnel   a temporary Cloudflare address (switched on from the panel)
    AskMyModel-NamedTunnel   your fixed Cloudflare address (switched on from the panel)
    AskMyModel-Admin         the Server Panel's fixed actions (only the panel's two accounts may ask it)
  OpenSSH Server          Windows' own, for the Server Panel's encrypted connection (port 22)
  Two local accounts      askadmin and askview: NOT administrators, no known password, may not sign in at the
                          screen or by Remote Desktop; they can only run Ask My Model's fixed actions over SSH with a
                          Server Panel's key.
Every download is checked before it is used: Node.js and Ollama against their published checksums, and Node.js,
Ollama and cloudflared with Windows' own signature check (they must be signed by their publishers).

1. INSTALL (once). Every step with its explanation: the "Ask My Model: client setup guide" (PDF) that comes with this kit.
   - Copy Ask-My-Model-ServerKit-Windows-<version>.tar.gz to the server, then in PowerShell opened as Administrator:
         cd $env:USERPROFILE\Downloads
         tar -xzf Ask-My-Model-ServerKit-Windows-<version>.tar.gz
         cd ask-my-model-server-windows
         powershell -ExecutionPolicy Bypass -File .\install.ps1 -ClientId <app id> -TenantId <tenant id>
     (-Base D:\AskMyModel-Server for another drive; -SkipModels to download the AI models later)
     The two IDs come from the app registration in Microsoft Entra (https://entra.microsoft.com). They are not secret.
   - The first install downloads about 4 GB (the AI engine and models) and takes 10-30 minutes.

2. CONNECT THE SERVER PANEL (once, for the first admin)
   - On your PC, in the Ask My Model Server Panel: Add a server > Your role > "First admin
     (new server)" > Copy command. Paste the command here in PowerShell opened as Administrator: your key is in it.
     (By hand, with the key in a file:
         powershell -ExecutionPolicy Bypass -File C:\AskMyModel-Server\kit\panel-access.ps1 -Key <file> -From <office public IP> -Name <your name>
     -AnyAddress instead of -From allows every address; the key is still needed)
   - It prints the server's fingerprint: paste it in the panel, then Connect. Then Security >
     Approval key... > Set up..., and Register beside the server's name. Everyone else is added in the panel: People > Add a person...

3. THE ADDRESS POWER BI USES (in the panel: Security > Change address...)
   - Cloudflare (no web server, no certificate): a temporary address at once, or your fixed address with a
     Cloudflare tunnel token. See cloudflared\README.txt.
   - Your own domain on this server's IIS with your certificate: see iis\README.txt, then in the panel
     Change address... > Your own domain.
   Then put the box in your reports, in the panel: Reports > Prepare visual (address built in) or Visual address
   (address typed in the report: Format > Connection > Server address). Set the visual's Report link.

4. SWITCH ON THE NIGHTLY BACKUP (the installer doesn't; PowerShell as Administrator)
         schtasks /Create /TN "Ask My Model backup" /SC DAILY /ST 02:15 /RU SYSTEM /TR "C:\AskMyModel-Server\kit\askmymodel-admin.cmd backup"
   Put a backup back:            C:\AskMyModel-Server\kit\askmymodel-admin.cmd restore <file>
   On a new server, after this one was lost: the same line with  --access  (the panel's people and approval keys, too)
   Look at everything at once:   powershell -ExecutionPolicy Bypass -File C:\AskMyModel-Server\kit\check.ps1

DAY TO DAY
   Everything is done in the Server Panel (status, logs, restart, AI models and settings, report knowledge,
   updates, people). At the server (PowerShell as Administrator):
         C:\AskMyModel-Server\kit\askmymodel-admin.cmd status
         C:\AskMyModel-Server\kit\askmymodel-admin.cmd logs bridge 100
         C:\AskMyModel-Server\kit\askmymodel-admin.cmd help
   Updates come from the panel (Install update...): it sends the new kit signed with your approval key; the
   server installs only kits with a valid signature, keeps a backup and goes back by itself if the new release
   doesn't answer.

ON A WINDOWS 10 / 11 PC
   The installer stops the PC from sleeping or hibernating while plugged in (-KeepSleep leaves that as it is).
   Windows Update restarts are fine: every Ask My Model service starts again by itself.

REMOVE
   C:\AskMyModel-Server\kit\uninstall.ps1                (keeps the folder: settings, definitions, models)
   C:\AskMyModel-Server\kit\uninstall.ps1 -RemoveData    (also deletes the folder; asks first)
