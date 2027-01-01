Fixed address (your own domain) through a Cloudflare named tunnel (set up and switched in the Server Panel)

Both addresses are set up on the server; one is in use at a time, switched in the Server Panel:
  Security > Change address...   temporary (trycloudflare.com, changes on restart)  <->  fixed (your domain, never changes)

Once, in the Cloudflare dashboard, https://dash.cloudflare.com (your domain must be on Cloudflare; turn on 2-step sign-in for that account):
  1. Networking > Tunnels > Create a tunnel > name it, for example "ask-my-model".
  2. Pick Debian / 64-bit. Do NOT run the install command it shows: copy only the long code after
     "service install" (the token). It is a secret: never paste it in a chat, a ticket or a file you share.
  3. Routes > Add route > Published application
       Subdomain: ask-my-model (or the name agreed)     Domain: your domain on Cloudflare
       Service URL: http://127.0.0.1:3220     (this one route only)
  4. Do NOT put a Cloudflare Access application in front of this hostname: the Power BI visual calls it from
     the viewer's browser and can't pass an Access login. The bridge's own Microsoft sign-in protects it.

Then in the Server Panel: Security > Change address... > Fixed, through Cloudflare. Type
https://ask-my-model.<your-domain>, paste the token, Save (approved with your approval password), then Switch to fixed. The server:
  - keeps the token root-only in /etc/ask-my-model/tunnel-token (never shown, never on a command line);
  - accepts it only with the approval key's signature (a token of another Cloudflare account would let that
    account route to this server);
  - starts its own named tunnel (ask-my-model-namedtunnel, a throw-away account, no access to the cloud's
    metadata service or the private network), checks the address reaches THIS bridge (a one-time secret), and
    only then uses it and stops the temporary tunnel. If a check fails, nothing changes.
Then prepare the visual once more and import it into the reports: it never changes again.

The server must reach Cloudflare on outbound port 7844 (TCP and UDP). Most networks allow it; ask your network team if not.

At the server's console instead (no panel): sudo askmymodel-admin set-fixed-address <https://...> with the token on
standard input, then sudo askmymodel-admin use-fixed-address. (config.yml.example: the older locally managed way.)
