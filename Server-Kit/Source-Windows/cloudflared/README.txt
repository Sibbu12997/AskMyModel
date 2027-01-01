Ask My Model through Cloudflare on a Windows server
==================================================
No web server, no certificate and no open port are needed: cloudflared (installed in C:\AskMyModel-Server\bin)
connects OUT to Cloudflare, and Cloudflare forwards https to Ask My Model on 127.0.0.1:3220.
All of it is switched in the Server Panel (Security > Change address...); nothing here needs to be done by hand.

  Temporary address   Change address... > Temporary > Switch to temporary. Cloudflare gives a https://<random>.trycloudflare.com
                      address at once; it CHANGES when the tunnel or the server restarts (the panel shows the new
                      one; give it to the visual again). Good for trying Ask My Model out.
  Fixed address       In the Cloudflare dashboard, https://dash.cloudflare.com (Networking > Tunnels, in some
                      accounts Zero Trust > Networks > Tunnels): create a tunnel, add a public
                      hostname (e.g. ai.yourcompany.com) with the service http://127.0.0.1:3220, and copy the tunnel
                      token. Then in the panel: Change address... > Fixed, through Cloudflare: type the address, paste
                      the token, Save, then Switch to fixed (approved with your approval password). The server checks
                      that the address reaches THIS server's AI before it switches.

Safety: the token is kept in C:\AskMyModel-Server\secure (administrators only; the tunnel's own Windows account may
read it, the AI service's may not), never on a command line or in a log. A Windows Firewall rule stops the tunnel
program from reaching your private networks (10.x, 172.16-31.x, 192.168.x, 169.254.x, 100.64.x): a route added in
the Cloudflare dashboard can reach only this server's Ask My Model. Keep the Cloudflare account protected with
two-step sign-in.
