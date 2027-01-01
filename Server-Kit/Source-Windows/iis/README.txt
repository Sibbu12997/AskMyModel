Ask My Model on your own domain, through this Windows server's IIS (Internet Information Services)
================================================================================================
Use this when your company wants its own address (e.g. https://ai.yourcompany.com) with its own certificate,
instead of a Cloudflare tunnel. IIS receives https on port 443 and forwards to Ask My Model on 127.0.0.1:3220,
which itself is never reachable from outside.

The exact settings for YOUR address (with your port) come from the server:
    C:\AskMyModel-Server\kit\askmymodel-admin.cmd web-settings https://ai.yourcompany.com
(or in the Server Panel: Security > Change address... > Your own domain,
"Settings for your IT" > Show...). In short:
  1. Server Manager > Add roles and features > Web Server (IIS).
  2. Install Microsoft's free IIS add-ons: URL Rewrite and Application Request Routing (ARR).
     https://www.iis.net/downloads/microsoft/url-rewrite
     https://www.iis.net/downloads/microsoft/application-request-routing
  3. ARR > Server Proxy Settings: Enable proxy; time-out 130 s; client IP in X-Forwarded-For WITHOUT the port.
  4. A site with an https binding for your name and your certificate; web.config.example (below) in its folder.
  5. URL Rewrite > View Server Variables: add HTTP_CF_CONNECTING_IP.
  6. DNS: an A record for the name pointing to this server's public IP; ports 443 (and 80) open.
  7. Server Panel: Change address... > Your own domain > Switch to your domain (it checks the address reaches THIS
     server's AI before anything switches).
The admin pages (/api/admin) are refused by IIS: the Server Panel reaches them through its SSH connection only.
