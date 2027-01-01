"use strict";

// Per-project switch for the shared Ask My Model visual code (visual-shared, copied in by sync.js).
// Power BI Service build: Format > Report link, sign-in with the viewer's Microsoft account, account menu.
export const SERVICE_MODE = true;

// The Ask My Model server's public https address, BUILT INTO the package (1.24): stamp-visual.cmd replaces this
// placeholder (and capabilities.json's WebAccess placeholder) with ASKMYMODEL_PUBLIC_URL from the Service bridge's
// .env. An unstamped package has no server (visual.ts sends nothing). There is no Server address setting.
export const DEFAULT_SERVER = "__ASKMYMODEL_PUBLIC_URL__";
