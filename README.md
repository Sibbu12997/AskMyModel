# Ask My Model

```
Ask My Model - code base
========================
A question box inside a Power BI report. People type a question in plain words and get the answer from the report's own data.

Service\Source\          the AI service (Node.js + Express): src\, its tests, and word lists in data\
Server-Kit\Source\       Linux server kit: install, update, backup, the panel's fixed actions
Server-Kit\Source-Windows\   Windows server kit: the same for Windows Server 2019+ and Windows 10/11
Server-Panel\Source\     the Windows program to look after a server, and the control window of the PC edition (C#)
Visual\Source\           Power BI visual "Ask My Model (Service)": the server's address is built in (Prepare visual)
Visual\Source-Address\   Power BI visual "Ask My Model": the server's address is typed in Format > Connection
PC-Kit\                  the PC edition's guide and setup (Windows PC without a server)
Documentation\           the guides as web pages and PDF; Ask-My-Model-Documentation.html is the complete documentation
Build-Tools\             builds and tests (Git Bash), pictures, guides
   tools\build-server-kit.sh, build-server-kit-windows.sh, build-server-panel.sh, build-pc-kit.sh
   guides\build-guides.py --pdf
Share\                   what goes to a client: programs and guides, no source code

Needed to build: Git Bash, Node.js (Build-Tools\runtime), .NET SDK, NSIS 3, Python 3, powerbi-visuals-tools.
```

Not in the repository, because of their size: the built programs and the PDFs (see Releases), `node_modules` (`npm ci` in each source folder), and `Build-Tools/runtime` (Node.js 26 in `runtime/node26`, cloudflared in `runtime/cloudflared`).
