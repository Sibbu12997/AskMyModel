Ask My Model - server kit for LINUX
==================================
For Ubuntu 24.04 LTS, in the cloud or in your office. This is the short version. Every step with its explanation is in the
"Ask My Model: client setup guide" (PDF) that comes with this kit.
Needs: 4 processor cores, 8 GB free memory (16 GB is better), 20 GB free disk, a mounted /data, internet for the first install.

1. COPY AND UNPACK
       scp Ask-My-Model-ServerKit-<version>.tar.gz <user>@<server>:/tmp/
       ssh <user>@<server>
       mkdir -p ~/askmymodel-kit && tar -xzf /tmp/Ask-My-Model-ServerKit-<version>.tar.gz -C ~/askmymodel-kit
       cd ~/askmymodel-kit/ask-my-model-server

2. INSTALL (Node.js, the AI engine Ollama with its models, the Cloudflare program, the AI service)
       sudo ASKMYMODEL_SERVICE_CLIENT_ID=<app id> ASKMYMODEL_SERVICE_TENANT_ID=<tenant id> ./install.sh
   The two IDs come from the app registration in Microsoft Entra (https://entra.microsoft.com). They are not secret.
   You can run it again safely: it keeps your settings.

3. CONNECT THE SERVER PANEL (once, for the first admin)
   On your Windows PC, in the Ask My Model Server Panel: Add a server > Your role > "First admin
   (new server)" > Copy command. Paste the command here at the server and press Enter: your key is in it.
   (By hand, with the key in a file: sudo /data/ask-my-model/kit/panel-access.sh --key <file> --from <office public IP> --name <your name>)
   It prints the server's fingerprint: paste it in the panel, then Connect.
   In the panel: Security > Approval key... > Set up..., then Register beside the server's name.
   Everyone else is added in the panel: People > Add a person...

4. GIVE THE SERVER ITS WEB ADDRESS
   In the panel: Security > Change address...
     temporary            at once, to try it out. It changes after a restart
     through Cloudflare   your own fixed address, no port opened: see cloudflared/README.txt
     your own web server  your domain and certificate on Apache or Nginx: "Settings for your IT" > Show... gives the exact lines

5. PUT THE BOX IN YOUR REPORTS
   In the panel: Reports > Prepare visual (address built in) or Visual address (address typed in the report).
   Import the file in Power BI and set its Report link.

6. SWITCH ON THE NIGHTLY BACKUP (the installer doesn't)
       (sudo crontab -l 2>/dev/null; echo '15 2 * * * /data/ask-my-model/kit/backup.sh >/dev/null 2>&1') | sudo crontab -

DAY TO DAY
   Everything is done in the Server Panel: status, logs, restart, updates, going back, backups, AI models and settings, report
   knowledge, people, the address. When the panel can't connect, at the server:
       sudo /data/ask-my-model/kit/check.sh                 everything at once
       journalctl -u ask-my-model -f                        the log, live
       sudo systemctl restart ask-my-model                  restart (people sign in again)
       sudo /data/ask-my-model/kit/backup.sh                back up now
       sudo /data/ask-my-model/kit/restore.sh <file>        put a backup back (--access: on a new server, after this one was lost)
       sudo ./update.sh                                    update, from the new kit's folder
       sudo /data/ask-my-model/kit/update.sh --rollback     go back to the version before
       sudo askmymodel-admin help                            all actions

LOCKED OUT (lost PC, key or approval password)
   Someone who can sign in to the server lets an admin back in:
       sudo /data/ask-my-model/kit/panel-access.sh --key <new key file> --name <name>
       sudo /data/ask-my-model/kit/panel-access.sh --kit-key <new approval key file> --name <name>
   Take all panel access away:  sudo /data/ask-my-model/kit/panel-access.sh --remove

HOW IT IS PROTECTED
   - The AI service (3220) and the AI engine (11434) listen on 127.0.0.1 only. Never open these ports.
   - Admins sign in to the account askadmin, viewers to askview, each person with their own key. The keys run Ask My Model's fixed
     actions only: no shell, no copying of files. The server refuses every change a viewer asks for.
   - The panel asks for the admin's approval password before a change (a backup starts without it). An update is installed only when it is signed with a key the server trusts.
     The server takes its first approval key once; after that only an admin, or panel-access.sh at the server, can change it.
   - Only AI models of the library (bridge/data/model-library.json, each at the version that passed our tests) can be used.
   - Every action is written to /var/log/ask-my-model/admin-actions.log (root only). The last admin can't be removed.

IN THIS KIT
   bridge/              the AI service (older name: bridge); no settings, no logs, no data
   models/              report knowledge: names, formulas, relationships (no data, no connection details)
   systemd/             the services
   cloudflared/         a fixed address through Cloudflare
   apache/, nginx/      a fixed address on your own web server
   env.server.example   the settings the installer starts from
   askmymodel-admin       the server's fixed actions       panel-access.sh   who may use them
   install.sh, update.sh, backup.sh, restore.sh, check.sh

Nothing here touches Apache, MySQL, PHP or other applications, and no firewall port is opened.
