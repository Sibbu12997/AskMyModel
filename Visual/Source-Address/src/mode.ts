"use strict";

// Per-project switch for the shared Ask My Model visual code.
// Power BI Service build: Format > Connection, sign-in with the viewer's Microsoft account, account menu.
export const SERVICE_MODE = true;

// Ask My Model 1.25 (18 Dec 2026): the server address is a Format pane setting (Format > Connection > Server
// address), so one package works with every Ask My Model server (Linux or Windows) and no stamping is needed.
// The visual talks to an address only after that address has answered as an Ask My Model server (visual.ts).
export const ADDRESS_IN_FORMAT = true;
export const DEFAULT_SERVER = "";
