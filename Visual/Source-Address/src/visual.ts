// GENERATED from visual-shared/src/visual.ts by visual-shared/sync.js. Do not edit here: edit the shared copy, then run "node visual-shared/sync.js".
"use strict";

import powerbi from "powerbi-visuals-api";
import { FormattingSettingsService } from "powerbi-visuals-utils-formattingmodel";
import "./../style/visual.less";

import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import IVisual = powerbi.extensibility.visual.IVisual;

import { renderChart, readChart, fallbackSpec, refreshCharts, Tooltip, ChartSpec, ChartOptions, PieMode, KpiValue, LegendValues, CHART_TYPES } from "./charts";
import { copyText, outlookComposeUrl } from "./share";
import { VisualFormattingSettingsModel, DEFAULT_WELCOME, DEFAULT_SAMPLES, DEFAULT_FOOTER, DEFAULT_PLACEHOLDER, OLD_DEFAULTS, CHART_LIMITS } from "./settings";
// Per project: SERVICE_MODE (Power BI Service build: Connection card, sign-in, account menu, key/session
// headers, report link) and the default server address. Everything else is the same in both builds.
import { SERVICE_MODE, DEFAULT_SERVER, ADDRESS_IN_FORMAT } from "./mode";
import { SessionStore, KeyValueStore, isReportLink, sessionKeyFor } from "./session-store";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type PeriodKey = "all" | "month" | "quarter" | "year" | "custom";
interface Period { key: PeriodKey; from: string; to: string; label: string }
interface DataRange { from: string; to: string }
interface LatestPeriods { month?: Period; quarter?: Period; year?: Period }
const iso = (y: number, m: number, d: number): string => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const niceDate = (v: string): string => { const [y, m, d] = v.split("-").map(Number); return `${d} ${MONTH_NAMES[m - 1]} ${y}`; };
const monthYear = (v: string): string => { const [y, m] = v.split("-").map(Number); return `${MONTH_NAMES[m - 1]} ${y}`; };
const isIsoDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
// (Service) Why nothing is sent yet. The server address is built into the visual package (stamp-visual.cmd, from
// the Ask My Model server's .env): a package without one sends nothing. Each visual needs its own Report link.
const NO_SERVER_NOTE = ADDRESS_IN_FORMAT
    ? "Server address missing. Enter it under Format > Connection > Server address. Your administrator provides it."
    : "This visual has no server address. Request the prepared visual from your Ask My Model administrator.";
// (1.25) Format > Connection > Server address: an https origin only (a host name, optional port; no path, user or query)
const SERVER_INVALID_NOTE = "Server address invalid. Enter only the https address, for example https://ai.yourcompany.com.";
const serverOrigin = (v: string): string => {
    const t = (v || "").trim().replace(/\/+$/, "").toLowerCase();
    return /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/.test(t) && !/:(0+|\d{6,})$/.test(t) ? t : "";
};
// What an Ask My Model server's open /ping answers: {"ok":true,"version":"2.2.41-service"} (nothing about any report)
const isAskMyModelPing = (b: unknown): boolean => {
    const o = b as { ok?: unknown; version?: unknown } | null;
    return !!o && o.ok === true && typeof o.version === "string" && /^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i.test(o.version);
};
const LINK_MISSING_NOTE = "Report link missing. Under Format > Report link, enter this report's address from app.powerbi.com (https://app.powerbi.com/groups/…/reports/…).";
const LINK_INVALID_NOTE = "Report link invalid. Copy the address of this report from app.powerbi.com (https://app.powerbi.com/groups/…/reports/…) and enter it under Format > Report link.";

type ConnectionState = "checking" | "live" | "limited" | "offline";
type StatusState = "ready" | "busy" | "done" | "error" | "info";
// A button under an answer: a ready-made plan (follow-ups) or a question to ask (options when the
// assistant asks back, or after something went wrong).
interface FollowUp { label: string; plan?: Record<string, unknown>; question?: string }
// What an answer was, kept for its Copy / Email buttons.
interface AnswerRecord { question: string; answer: string; more: string[]; period: string; requestId?: string; plan?: Record<string, unknown>; canPin?: boolean }
interface BridgeResult {
    error?: unknown;
    answer?: unknown;
    details?: unknown;
    expand?: unknown;
    more?: unknown;
    suggestions?: unknown;
    suggestionsTitle?: unknown;
    mode?: unknown;
    periodUsed?: unknown;
    chart?: unknown;
    view?: unknown;      // "list": the question asked for a table
    kind?: unknown;
    timings?: { totalMs?: unknown } | null;
    parts?: unknown;     // the answer in parts (bridge 22 Oct 2026+): { body, scope, notes[] }
    understood?: unknown; // how the question was read: { parts: [{ kind, text, options }] }
    requestId?: unknown;  // names the answer for its thumbs up / down
    drill?: unknown;      // click a bar to look inside it (bridge drill.js)
    live?: unknown;
    better?: unknown;         // "lower": the answer's main figure is better lower (returns, wastage...): colors swap
    lowerIsBetter?: unknown;  // the names of every such figure in it (its lines "• Wastage: ..." swap too)
    higherIsBetter?: unknown; // and of the usual ones, when the main figure is a lower-is-better one
}
// Click a bar: the members the bars stand for (label -> value) and ready-made plans with an empty filter (slot).
interface DrillOption { label: string; question: string; plan: Record<string, unknown> }
interface Drill { slot: number; placeholder: string; noun: string; members: Record<string, string | number>; options: DrillOption[] }
function readDrill(v: unknown): Drill | null {
    const d = v as Drill;
    if (!d || typeof d !== "object" || !Number.isInteger(d.slot) || d.slot < 0 || typeof d.placeholder !== "string" || !d.members || typeof d.members !== "object") return null;
    const members: Record<string, string | number> = {};
    for (const [k, x] of Object.entries(d.members).slice(0, 200)) if (typeof x === "string" || typeof x === "number") members[k] = x;
    const options = (Array.isArray(d.options) ? d.options : []).filter(o => !!o && typeof o.label === "string" && typeof o.question === "string" && !!o.plan && typeof o.plan === "object"
        && Array.isArray((o.plan as { filters?: unknown }).filters) && ((o.plan as { filters: unknown[] }).filters.length > d.slot)).slice(0, 4);
    return options.length && Object.keys(members).length ? { slot: d.slot, placeholder: d.placeholder, noun: typeof d.noun === "string" ? d.noun : "", members, options } : null;
}
// Pinned and recent questions (bridge saved-questions.js).
interface SavedQuestion { question: string; plan?: Record<string, unknown> }
interface SavedLists { available?: boolean; pinned?: SavedQuestion[]; recent?: SavedQuestion[] }
const savedList = (v: unknown): SavedQuestion[] => (Array.isArray(v) ? v.filter((x): x is SavedQuestion => !!x && typeof (x as SavedQuestion).question === "string").slice(0, 12)
    .map(x => ({ question: x.question, ...(x.plan && typeof x.plan === "object" && !Array.isArray(x.plan) ? { plan: x.plan } : {}) })) : []);
// The answer itself, the period line and the notes (shown folded into one line under the answer).
interface AnswerParts { body: string; scope: string; notes: string[] }
function readParts(v: unknown): AnswerParts | null {
    const p = v as AnswerParts;
    if (!p || typeof p !== "object" || typeof p.body !== "string" || !p.body.trim()) return null;
    return { body: p.body.trim(), scope: typeof p.scope === "string" ? p.scope.trim() : "", notes: (Array.isArray(p.notes) ? p.notes.filter((x): x is string => typeof x === "string") : []).map(n => n.trim()).filter(Boolean).slice(0, 8) };
}
// How the question was read (bridge understood.js): parts, each with ready-made changes.
interface UnderstoodOption { label: string; question: string; plan: Record<string, unknown> }
interface UnderstoodPart { kind: string; text: string; options: UnderstoodOption[] }
function readUnderstood(v: unknown): UnderstoodPart[] {
    const parts = (v as { parts?: unknown })?.parts;
    if (!Array.isArray(parts)) return [];
    return parts.filter((p): p is UnderstoodPart => !!p && typeof (p as UnderstoodPart).text === "string" && typeof (p as UnderstoodPart).kind === "string").slice(0, 8)
        .map(p => ({ kind: p.kind, text: p.text, options: (Array.isArray(p.options) ? p.options : []).filter(o => !!o && typeof o.label === "string" && typeof o.question === "string" && !!o.plan && typeof o.plan === "object").slice(0, 8) }));
}
// What the bridge is doing for a question (GET /api/progress).
interface Progress { stage?: string; label?: string; step?: number; steps?: number; usualSeconds?: number }
interface HealthBody {
    ollama?: { reachable?: boolean; modelAvailable?: boolean; warmup?: string };
    powerBi?: { reachable?: boolean };
    dataRange?: { from?: string; to?: string } | null;
    periods?: Record<string, { from?: string; to?: string; label?: string } | null> | null;
    model?: { title?: string; ready?: boolean; familiar?: boolean; suggestions?: unknown; openReports?: unknown; matchedBy?: unknown; preparing?: boolean };
    signIn?: { required?: boolean; status?: string; name?: string; user?: string };
    // (Service) where this visual's report stands for this viewer: missing | invalid | sign_in | preparing | ready | denied | failed
    report?: { state?: string; message?: string };
}
function readFollowUps(result: BridgeResult | null): FollowUp[] {
    if (!Array.isArray(result?.suggestions)) return [];
    return (result?.suggestions as unknown[]).filter((x): x is FollowUp => {
        const f = x as FollowUp;
        return !!f && typeof f.label === "string" && ((!!f.plan && typeof f.plan === "object") || (typeof f.question === "string" && !!f.question.trim()));
    }).slice(0, result?.mode === "general" ? 12 : 4);
}
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
// 3400 -> "3.4 s", 12400 -> "12 s", 75000 -> "1 min 15 s"
const duration = (ms: number): string => {
    const s = ms / 1000;
    if (s < 0.05) return "less than 0.1 s";
    if (s < 10) return `${s.toLocaleString("en-US", { maximumFractionDigits: 1 })} s`;
    if (s < 60) return `${Math.round(s)} s`;
    const m = Math.floor(s / 60), r = Math.round(s - m * 60);
    return r ? `${m} min ${r} s` : `${m} min`;
};

// An answer the bridge gave for something it could not do (already in plain words, often with options).
class BridgeAnswerError extends Error {
    constructor(message: string, public followUps: FollowUp[] = [], public followUpsTitle = "") { super(message); }
}

// Small line icons (no external files: the visual runs offline).
const ICONS: Record<string, string> = {
    send: "M4 12 20 4l-4 16-4-6-8-2Zm8 2 8-10",
    compose: "M11 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6M17.5 3.5l3 3L12 15H9v-3l8.5-8.5Z",
    stop: "M7 7h10v10H7z",
    retry: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4",
    chevron: "m6 9 6 6 6-6",
    next: "m9 6 6 6-6 6",
    calendar: "M7 3v3M17 3v3M4 9h16M5 5h14v15H5z",
    copy: "M9 9h10v11H9zM5 15V4h10",
    mail: "M4 6h16v12H4zM4 7l8 6 8-6",
    edit: "M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4",
    check: "m5 12.5 4.5 4.5L19 7.5",
    close: "M6 6l12 12M18 6 6 18",
    bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4.9 1 .9 1.7V16h5.2v-.4c0-.7.3-1.3.9-1.7A6 6 0 0 0 12 3Z",
    alert: "M12 9v4M12 16.5v.5M10.3 4.2 2.7 18a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z",
    info: "M12 11v6M12 7.5v.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
    logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H10",
    up: "M7 10v10H4V10h3Zm0 0 4-7c1.2 0 2 1 2 2.2V9h5.3a2 2 0 0 1 2 2.3l-1.2 7a2 2 0 0 1-2 1.7H7",
    down: "M7 14V4H4v10h3Zm0 0 4 7c1.2 0 2-1 2-2.2V15h5.3a2 2 0 0 0 2-2.3l-1.2-7a2 2 0 0 0-2-1.7H7",
    pin: "M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6ZM12 14v7",
    saved: "M6 3h12v18l-6-4.5L6 21z",
    trend: "M3 17l6-6 4 4 8-8M15 7h6v6"
};
function icon(name: string): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", `am-icon am-icon-${name}`);
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", ICONS[name]);
    svg.appendChild(path);
    return svg;
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
};
const button = (className: string, text = ""): HTMLButtonElement => {
    const b = el("button", className, text);
    b.type = "button";
    return b;
};
// A button that shows only an icon: its name is the tooltip and what screen readers say.
const iconButton = (className: string, iconName: string, label: string): HTMLButtonElement => {
    const b = button(`am-icon-btn ${className}`);
    b.append(icon(iconName));
    b.title = label;
    b.setAttribute("aria-label", label);
    return b;
};

interface OpenMenu { menu: HTMLElement; trigger: HTMLButtonElement }

export class Visual implements IVisual {
    private static detailsCount = 0;   // ids that tie each Explain button to its panel
    private target: HTMLElement;
    private host: powerbi.extensibility.visual.IVisualHost;
    private root: HTMLElement;
    private header: HTMLElement;
    private titleElement: HTMLElement;
    private subtitleElement: HTMLElement;
    private badge: HTMLElement;
    private summaryButton: HTMLButtonElement;
    private savedButton: HTMLButtonElement;
    private savedMenu: HTMLElement;
    private pinned = new Set<string>();   // the viewer's pinned questions (for each answer's pin / unpin button)
    private newChatButton: HTMLButtonElement;
    private stopButton: HTMLButtonElement;
    private retryButton: HTMLButtonElement;
    // period selector (header dropdown)
    private periodButton: HTMLButtonElement;
    private periodLabel: HTMLElement;
    private periodShort: HTMLElement;
    private periodMenu: HTMLElement;
    private periodItems: HTMLElement;
    private periodCustom: HTMLElement;
    private periodError: HTMLElement;
    private fromInput: HTMLInputElement;
    private toInput: HTMLInputElement;
    private messages: HTMLElement;
    private chips: HTMLElement;
    private suggestPop: HTMLElement;
    private suggestButton: HTMLButtonElement;
    private status: HTMLElement;
    private statusText: HTMLElement;
    private statusIcon: HTMLElement;
    private composer: HTMLElement;
    private input: HTMLTextAreaElement;
    private sendButton: HTMLButtonElement;
    private sendText: HTMLElement;
    private footer: HTMLElement;
    private footerText: HTMLElement;
    private welcomeBubble: HTMLElement | null = null;
    private typing: HTMLElement | null = null;
    private typingTimer: number | null = null;
    private progressTimer: number | null = null;
    private openMenu: OpenMenu | null = null;
    private statusDismissed = "";
    private heard!: HTMLElement;
    private heardTimer: number | null = null;
    private statusTimer: number | null = null;

    private activeRequestController: AbortController | null = null;
    private stopRequested = false;
    private clearRequested = false;
    private lastQuestion = "";
    private lastPlan: Record<string, unknown> | undefined = undefined;   // the failed question's plan (chip / period re-ask)
    private conversationStarted = false;
    private connection: ConnectionState = "checking";
    private connectionNote = "";
    private healthTimer: number | null = null;
    private healthMisses = 0;   // checks in a row that could not reach Ask My Model
    private healthInFlight = false;
    private preparingTimer: number | null = null;
    private preparingTries = 0; // quick re-checks while the server gets this report's model ready
    private renderedSamples = "";
    private sampleCount = 0;
    private viewerName = "";
    private lowerBetter = new Set<string>();   // while an answer is drawn: its lower-is-better figures (renderLine)
    private higherBetter = new Set<string>();
    private moveFigures: string[] = [];       // the figures of a list of changes, from its heading ("Change by item · Sales | Wastage")
    private viewerAccount = "";   // the "Viewer name" field's value as Power BI gives it (e.g. the viewer's UPN)
    private pageValue: { field: string; value: number } | null = null;
    private dataRange: DataRange | null = null;
    private latest: LatestPeriods = {};
    private period: Period | null = null;
    private periodTouched = false;
    private appliedDefault = "";
    private lastAsked: { question: string; plan?: Record<string, unknown> } | null = null;
    // Fields bound to this visual tell the bridge which open report this is.
    private boundFields: string[] = [];
    private reportHint = "";
    private modelSuggestions = "";
    private modelTitle = "";
    private refreshAfterAnswer = false;
    private busy = false;
    private settings: VisualFormattingSettingsModel = new VisualFormattingSettingsModel();
    private tooltip: Tooltip;
    private themeMain = "#4c3fd6";
    private readonly formattingSettingsService = new FormattingSettingsService();
    private readonly onDocumentPointer = (event: PointerEvent): void => {
        const m = this.openMenu;
        const t = event.target as Node | null;
        if (m && t && !m.menu.contains(t) && !m.trigger.contains(t)) this.closeMenu(false);
    };

    // Service build (1.24): the server address is BUILT INTO the package (mode.ts DEFAULT_SERVER, written by
    // stamp-visual.cmd from the Ask My Model server's .env ASKMYMODEL_PUBLIC_URL; capabilities.json allows that one
    // address only). There is no Server address or Access key setting, nothing about servers is stored, and an
    // unstamped package has no server at all (nothing is sent). Desktop build: the bridge on this PC.
    private static readonly stampedServer: string = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(DEFAULT_SERVER) ? DEFAULT_SERVER : "";
    private get serverBase(): string {
        if (!SERVICE_MODE) return DEFAULT_SERVER;
        // (1.25) the Format pane address, and only once it has answered as an Ask My Model server (checkHealth):
        // until then nothing at all is sent to it except that open /ping, which carries nothing.
        if (ADDRESS_IN_FORMAT) return this.verifiedServer && this.verifiedServer === this.formatServer ? this.verifiedServer : "";
        return Visual.stampedServer;
    }
    private get formatServerText(): string { return ADDRESS_IN_FORMAT ? (this.settings?.connection?.serverAddress?.value || "").trim() : ""; }
    private get formatServer(): string { return serverOrigin(this.formatServerText); }
    private verifiedServer = "";   // the Format address that answered as an Ask My Model server
    private serverKey = "";        // the Format address last seen: a change means another server (sign-in dropped here)
    // Format > Report link (this report's app.powerbi.com address): the ONLY thing that tells the server which
    // report, and so which semantic model, this visual answers from. Each visual has its own; nothing is shared
    // between visuals or reports. Anything that isn't a report address is not sent (the server checks it too).
    private get reportLinkText(): string { return SERVICE_MODE ? (this.settings.connection.reportLink.value || "").trim() : ""; }
    private get reportLink(): string {
        const v = this.reportLinkText;
        return isReportLink(v) ? v : "";
    }
    // Why this visual can't ask the server anything yet ("" = it can; signing in is handled by the health check).
    private get connectionProblem(): string {
        if (!SERVICE_MODE) return "";
        if (ADDRESS_IN_FORMAT && !this.formatServerText) return NO_SERVER_NOTE;
        if (ADDRESS_IN_FORMAT && !this.formatServer) return SERVER_INVALID_NOTE;
        if (!ADDRESS_IN_FORMAT && !this.serverBase) return NO_SERVER_NOTE;
        if (!this.reportLinkText) return LINK_MISSING_NOTE;
        if (!this.reportLink) return LINK_INVALID_NOTE;
        return "";
    }
    private get bridgeUrl(): string { return `${this.serverBase}/api/query`; }
    private get healthUrl(): string { return `${this.serverBase}/health`; }
    // What identifies the viewer to the server: their sign-in session only (no key: 1.24).
    private get authHeaders(): Record<string, string> {
        if (!SERVICE_MODE) return {};
        return this.session ? { "X-AskMyModel-Session": this.session } : {};
    }
    // Which report a pinned question or a chat belongs to (Service: this visual's Report link; the server files it
    // by the report's id. Desktop: the report's title).
    private get savedReportKey(): string { return SERVICE_MODE ? this.reportLink : this.modelTitle; }
    // Sign-in (Service): the viewer signs in with their own Microsoft account, so answers only include data they
    // may see. The visual holds only a random session id, kept in Power BI's local storage for visuals so that
    // going to another page and back (which recreates the visual) does not ask for a new sign-in; the server
    // checks it on every call, only from this browser, and it ends with sign-out or its time limits.
    private session = "";
    private sessionStore: SessionStore = new SessionStore(null);
    // A sign-in is filed under the (built-in) server address: every Ask My Model visual finds it (session-store.ts).
    private get sessionConn(): string { return sessionKeyFor(this.serverBase); }
    // A saved session is read back before any health check or question goes out (each waits for it), so the
    // first check already carries it and the server confirms it.
    private sessionReady: Promise<void> = Promise.resolve();
    private sessionRestored = false;   // this.session came from storage (not yet confirmed by this visual)
    private async restoreSession(): Promise<void> {
        if (!SERVICE_MODE || !this.sessionStore.available || this.session || !this.serverBase) return;
        const conn = this.sessionConn;
        const saved = await this.sessionStore.load(conn);
        if (saved && !this.session && !this.destroyed && conn === this.sessionConn) { this.session = saved; this.sessionRestored = true; }
    }
    // While this visual waits for a sign-in, it looks every few seconds whether one was made through another
    // Ask My Model visual, so a visual on the same page as the one signed in on follows by itself. Only the local
    // visual storage is read; nothing is sent until a sign-in is found.
    private watchTimer: number | null = null;
    private watchShared(): void {
        if (!SERVICE_MODE || this.watchTimer !== null || this.destroyed || !this.sessionStore.available || !this.serverBase) return;
        const tick = async (): Promise<void> => {
            this.watchTimer = null;
            if (this.destroyed || this.session || this.signInTimer !== null) return;
            const conn = this.sessionConn;
            const found = await this.sessionStore.load(conn);
            if (this.destroyed || this.session || this.signInTimer !== null || conn !== this.sessionConn) return;
            if (found) {
                this.session = found;
                this.sessionRestored = true;
                this.signInCard?.closest(".am-signin-row")?.remove();
                this.signInCard = null;
                void this.checkHealth();
                return;
            }
            this.watchTimer = window.setTimeout(() => { void tick(); }, 3000);
        };
        this.watchTimer = window.setTimeout(() => { void tick(); }, 3000);
    }
    // This visual's conversation, so "show it as a donut" redraws this visual's last answer (and no other
    // visual's or viewer's). New with every New chat. Not a secret: the bridge also keys it by the viewer.
    private conversation = Visual.newConversation();
    private static conversationCount = 0;
    private static newConversation(): string {
        try { if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join(""); } catch { /* fall back below */ }
        // (no Math.random: the Power BI visual lint rules refuse it; this id is not a secret, only unique per chat)
        Visual.conversationCount += 1;
        return `${Date.now().toString(36)}${performance.now().toString(36).replace(".", "")}${Visual.conversationCount.toString(36)}`.padEnd(16, "0").slice(0, 64);
    }
    private signedInName = "";
    private signInCard: HTMLElement | null = null;
    private signInTimer: number | null = null;
    private accountBar: HTMLElement;          // the avatar button's holder in the header
    private accountButton: HTMLButtonElement;
    private accountMenu: HTMLElement;
    private configured = false;  // the first update has run (fields and Format pane settings known)
    private signInStarting = false;
    private linkKey = "";        // the Report link last used: a change means another report (the sign-in stays)
    private healthAgain = false; // a setting changed while a health check was running: check again after it

    constructor(options: VisualConstructorOptions) {
        this.target = options.element;
        this.host = options.host;
        this.target.replaceChildren();
        if (SERVICE_MODE) {
            let storage: KeyValueStore | null = null;
            try { storage = (options.host as unknown as { storageV2Service?: KeyValueStore }).storageV2Service || null; } catch { storage = null; }
            this.sessionStore = new SessionStore(storage);
            // (what visuals 1.21-1.23 kept in this storage: server addresses, shared Report links; never used again)
            this.sessionStore.forgetRetired();
        }

        this.root = el("div", "ask-my-model");
        this.root.tabIndex = 0;
        this.root.setAttribute("role", "group");
        this.root.setAttribute("aria-label", "Ask My Model");
        this.tooltip = new Tooltip(this.root);
        // The report theme's first color, for single-series charts (asked for first, so it is theme color 1).
        try { this.themeMain = this.host.colorPalette.getColor("Ask My Model main").value || this.themeMain; } catch { /* keep the default */ }

        // ---- header: brand on the left; period, status, new chat, account on the right
        this.header = el("header", "am-header");
        const brand = el("div", "am-brand");
        const logo = el("span", "am-logo");
        logo.setAttribute("aria-hidden", "true");
        const heading = el("div", "am-heading");
        this.titleElement = el("div", "am-title", "Ask My Model");
        this.titleElement.setAttribute("role", "heading");
        this.titleElement.setAttribute("aria-level", "1");
        this.subtitleElement = el("div", "am-subtitle");
        heading.append(this.titleElement, this.subtitleElement);
        brand.append(logo, heading);

        const actions = el("div", "am-header-actions");
        this.retryButton = button("am-header-button am-retry");
        this.retryButton.append(icon("retry"), el("span", "am-button-text"));
        this.retryButton.hidden = true;

        this.periodButton = button("am-period-btn");
        this.periodButton.setAttribute("aria-haspopup", "true");
        this.periodButton.setAttribute("aria-expanded", "false");
        this.periodLabel = el("span", "am-period-label", "All data");
        this.periodShort = el("span", "am-period-short", "All");
        this.periodButton.append(icon("calendar"), this.periodLabel, this.periodShort, icon("chevron"));
        this.periodButton.hidden = true;

        this.badge = el("span", "am-badge");
        this.badge.setAttribute("role", "status");
        this.badge.tabIndex = 0;   // its tooltip (the connection details) is reachable by keyboard too
        this.badge.append(el("span", "am-dot"));

        // "What changed": a summary of the report's key figures now vs before (bridge summary.js)
        this.summaryButton = button("am-header-button am-summary-btn");
        this.summaryButton.append(icon("trend"), el("span", "am-button-text", "What changed"));
        this.summaryButton.title = "What changed: key figures compared with the previous period, with the largest increases and decreases";
        this.summaryButton.setAttribute("aria-label", this.summaryButton.title);
        // Pinned and recent questions
        this.savedButton = iconButton("am-header-icon am-saved-btn", "saved", "Pinned and recent questions");
        this.savedButton.setAttribute("aria-haspopup", "true");
        this.savedButton.setAttribute("aria-expanded", "false");

        this.newChatButton = iconButton("am-header-icon am-new", "compose", "New chat");
        this.newChatButton.append(el("span", "am-button-text"));

        this.accountBar = el("div", "am-account");
        this.accountBar.hidden = true;
        this.accountButton = button("am-account-btn");
        this.accountButton.setAttribute("aria-haspopup", "true");
        this.accountButton.setAttribute("aria-expanded", "false");
        this.accountBar.appendChild(this.accountButton);
        actions.append(this.retryButton, this.periodButton, this.summaryButton, this.savedButton, this.badge, this.newChatButton, this.accountBar);

        // ---- the period menu (a plain container, not a <form>: the Power BI sandbox blocks form submits)
        this.periodMenu = el("div", "am-menu am-period-menu");
        this.periodMenu.setAttribute("role", "menu");
        this.periodMenu.setAttribute("aria-label", "Period used for answers");
        this.periodMenu.hidden = true;
        this.periodItems = el("div", "am-menu-items");
        this.periodCustom = el("div", "am-period-custom");
        this.periodCustom.setAttribute("role", "group");
        this.periodCustom.setAttribute("aria-label", "Custom range");
        this.periodCustom.hidden = true;
        const dateInput = (label: string): HTMLInputElement => {
            const input = el("input", "am-date");
            input.type = "date";
            input.setAttribute("aria-label", `${label} date`);
            input.addEventListener("keydown", (event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); this.applyCustomPeriod(); } });
            return input;
        };
        this.fromInput = dateInput("From");
        this.toInput = dateInput("To");
        const field = (label: string, input: HTMLInputElement): HTMLElement => {
            const f = el("label", "am-date-field");
            f.append(el("span", "am-date-label", label), input);
            return f;
        };
        this.periodError = el("div", "am-period-error");
        this.periodError.setAttribute("role", "alert");
        const customButtons = el("div", "am-period-actions");
        const cancel = button("am-btn am-btn-quiet am-period-cancel", "Cancel");
        const apply = button("am-btn am-btn-primary am-period-apply", "Apply");
        apply.addEventListener("click", () => this.applyCustomPeriod());
        cancel.addEventListener("click", () => { this.periodCustom.hidden = true; this.renderPeriodBar(); this.focusFirst(this.periodMenu); });
        customButtons.append(cancel, apply);
        this.periodCustom.append(el("div", "am-date-row"), this.periodError, customButtons);
        (this.periodCustom.firstChild as HTMLElement).append(field("From", this.fromInput), field("To", this.toInput));
        this.periodMenu.append(this.periodItems, this.periodCustom);

        // ---- the account menu (Service)
        this.accountMenu = el("div", "am-menu am-account-menu");
        this.accountMenu.setAttribute("role", "menu");
        this.accountMenu.setAttribute("aria-label", "Account");
        this.accountMenu.hidden = true;

        // ---- pinned and recent questions
        this.savedMenu = el("div", "am-menu am-saved-menu");
        this.savedMenu.setAttribute("role", "menu");
        this.savedMenu.setAttribute("aria-label", "Pinned and recent questions");
        this.savedMenu.hidden = true;

        this.header.append(brand, actions, this.periodMenu, this.accountMenu, this.savedMenu);

        // ---- conversation
        this.messages = el("main", "am-messages");
        // (31 Dec 2026) a screen reader hears what announce() is given, not every text of a new card (an answer was 700 characters, buttons first)
        this.heard = el("div", "am-heard");
        this.heard.setAttribute("role", "status");
        this.chips = el("div", "am-chips");
        this.chips.setAttribute("role", "group");
        this.chips.setAttribute("aria-label", "Suggested questions");

        // ---- hints / problems bar (slim, dismissible), question box, footer
        this.status = el("div", "am-status am-status-empty");
        this.status.setAttribute("role", "status");
        this.statusIcon = el("span", "am-status-icon");
        this.statusText = el("span", "am-status-text");
        const dismiss = iconButton("am-status-close", "close", "Dismiss");
        dismiss.addEventListener("click", () => { this.statusDismissed = this.statusText.textContent || ""; this.setStatus("", "ready"); this.input.focus({ preventScroll: true }); });
        this.status.append(this.statusIcon, this.statusText, dismiss);

        const composerWrap = el("div", "am-composer-wrap");
        this.suggestPop = el("div", "am-suggest-pop");
        this.suggestPop.setAttribute("role", "group");
        this.suggestPop.setAttribute("aria-label", "Suggested questions");
        this.suggestPop.hidden = true;
        this.suggestPop.append(el("div", "am-pop-title", "Suggested questions"));
        this.composer = el("div", "am-composer");
        this.suggestButton = iconButton("am-suggest-btn", "bulb", "Suggested questions");
        this.suggestButton.setAttribute("aria-haspopup", "true");
        this.suggestButton.setAttribute("aria-expanded", "false");
        this.suggestButton.hidden = true;
        this.input = el("textarea", "am-input");
        this.input.rows = 1;
        this.input.placeholder = DEFAULT_PLACEHOLDER;
        this.input.setAttribute("aria-label", "Your question");
        this.sendButton = button("am-send");
        this.sendText = el("span", "am-send-text", "Send");
        this.sendButton.append(icon("send"), this.sendText);
        this.sendButton.setAttribute("aria-label", "Send");
        this.stopButton = button("am-stop");
        this.stopButton.append(icon("stop"), el("span", "am-button-text"));
        this.stopButton.hidden = true;
        this.composer.append(this.suggestButton, this.input, this.sendButton, this.stopButton);
        composerWrap.append(this.suggestPop, this.composer);

        this.footer = el("footer", "am-footer");
        const hint = el("span", "am-hint", "Shift+Enter for a new line");
        this.footerText = el("span", "am-footer-text", DEFAULT_FOOTER);
        this.footer.append(hint, this.footerText);

        this.root.append(this.header, this.messages, this.status, composerWrap, this.footer, this.heard);
        this.target.appendChild(this.root);

        // ---- events
        this.newChatButton.addEventListener("click", () => this.clearChat());
        this.stopButton.addEventListener("click", () => this.stopGeneration());
        this.retryButton.addEventListener("click", () => {
            if (!this.lastQuestion) return;
            this.input.value = this.lastQuestion;
            void this.sendQuestion(this.lastPlan);
        });
        this.periodButton.addEventListener("click", () => this.toggleMenu(this.periodMenu, this.periodButton));
        this.accountButton.addEventListener("click", () => this.toggleMenu(this.accountMenu, this.accountButton));
        this.savedButton.addEventListener("click", () => this.toggleMenu(this.savedMenu, this.savedButton));
        this.summaryButton.addEventListener("click", () => {
            if (this.busy) return;
            // (a question being typed stays in the box)
            const draft = this.input.value;
            this.input.value = "What changed?";
            const asking = this.sendQuestion(undefined, { action: "summary" });
            this.input.value = draft;
            this.fitInput();
            void asking;
        });
        this.suggestButton.addEventListener("click", () => this.toggleMenu(this.suggestPop, this.suggestButton));
        this.sendButton.addEventListener("click", () => { void this.sendQuestion(); });
        this.input.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void this.sendQuestion(); }
        });
        this.input.addEventListener("input", () => this.fitInput());
        this.root.addEventListener("keydown", (event: KeyboardEvent) => {
            if (event.key === "Escape" && this.openMenu) { event.preventDefault(); event.stopPropagation(); this.closeMenu(true); return; }
            if ((event.key === "ArrowDown" || event.key === "ArrowUp") && this.openMenu && this.openMenu.menu.contains(event.target as Node)
                && !(event.target instanceof HTMLInputElement)) {
                event.preventDefault();
                this.moveFocus(this.openMenu.menu, event.key === "ArrowDown" ? 1 : -1);
                return;
            }
            if (event.key === "Enter" && event.target === this.root) { event.preventDefault(); this.input.focus(); }
        });
        document.addEventListener("pointerdown", this.onDocumentPointer, true);

        this.applyWording();
        this.showWelcome();
        this.renderChips(DEFAULT_SAMPLES);
        this.setConnection("checking", "Connecting to Ask My Model…");
        // the first check waits for the first update (Format pane settings and fields), see update()
        this.healthTimer = window.setInterval(() => { void this.checkHealth(); }, 30000);
    }

    private destroyed = false;
    public destroy(): void {
        this.destroyed = true;
        if (this.healthTimer !== null) window.clearInterval(this.healthTimer);
        if (this.signInTimer !== null) window.clearTimeout(this.signInTimer);
        if (this.watchTimer !== null) window.clearTimeout(this.watchTimer);
        if (this.preparingTimer !== null) window.clearTimeout(this.preparingTimer);
        if (this.typingTimer !== null) window.clearInterval(this.typingTimer);
        if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
        this.healthTimer = null;
        document.removeEventListener("pointerdown", this.onDocumentPointer, true);
        this.activeRequestController?.abort();
    }

    // ------------------------------------------------------------ formatting
    public update(options: VisualUpdateOptions): void {
        const firstUpdate = !this.configured;
        // (an update without data, as some resizes are, says nothing about the settings: they stay. Read as empty, the Report link was "another report")
        if (firstUpdate || options.dataViews?.[0]) this.settings = this.formattingSettingsService.populateFormattingSettingsModel(VisualFormattingSettingsModel, options.dataViews?.[0]);
        this.configured = true;
        if (SERVICE_MODE) {
            const link = this.reportLinkText;
            if (!firstUpdate && link !== this.linkKey) {
                // Another Report link: another report and model. The viewer stays signed in; everything shown about
                // the old report goes, and the new one is checked at once.
                this.modelTitle = "";
                this.forgetPerson();
                this.healthMisses = 0;
                if (this.healthInFlight) this.healthAgain = true;     // that check still used the old link
                if (this.busy) this.refreshAfterAnswer = true;
                window.setTimeout(() => { void this.checkHealth(); }, 0);
            }
            this.linkKey = link;
            // (1.25) Another server address: the sign-in belonged to the old server, so it is dropped HERE (kept in
            // storage for that server), nothing shown about the old server stays, and the new address is checked.
            const server = this.formatServerText;
            if (ADDRESS_IN_FORMAT && !firstUpdate && server !== this.serverKey) {
                this.verifiedServer = "";
                this.session = "";
                this.sessionRestored = false;
                this.signedInName = "";
                if (this.signInTimer !== null) { window.clearTimeout(this.signInTimer); this.signInTimer = null; }
                if (this.watchTimer !== null) { window.clearTimeout(this.watchTimer); this.watchTimer = null; }
                this.signInCard?.closest(".am-signin-row")?.remove();
                this.signInCard = null;
                this.hideAccount();
                this.modelTitle = "";
                this.forgetPerson();
                this.healthMisses = 0;
                if (this.healthInFlight) this.healthAgain = true;
                if (this.busy) this.activeRequestController?.abort();
                window.setTimeout(() => { void this.checkHealth(); }, 0);
            }
            this.serverKey = server;
        }
        // (Service: a sign-in saved before the visual was recreated is read back first; the health check confirms it)
        if (firstUpdate) {
            this.sessionReady = this.restoreSession().catch(() => undefined);
            window.setTimeout(() => { void this.checkHealth(); }, 0);
        }
        const s = this.settings;

        // Viewer name from the optional "Viewer name" measure (e.g. USERPRINCIPALNAME()), evaluated by Power BI.
        const values = options.dataViews?.[0]?.categorical?.values || [];
        const userValue = values.find(v => v.source?.roles?.["userName"])?.values?.[0];
        this.viewerName = typeof userValue === "string" ? Visual.firstName(userValue) : "";
        this.viewerAccount = typeof userValue === "string" ? userValue.slice(0, 200) : "";
        // The "This report" measure as the page shows it (under the page's filters and slicers): the bridge
        // compares it with the whole report to say when page filters change the figures (it can't apply them:
        // the visuals API doesn't say which filters are set).
        const link = values.find(v => v.source?.roles?.["reportLink"]);
        const linkValue = link?.values?.[0];
        this.pageValue = link && typeof linkValue === "number" && Number.isFinite(linkValue) && link.source?.queryName
            ? { field: String(link.source.queryName), value: linkValue } : null;

        const css = (name: string, value: string): void => this.root.style.setProperty(name, value);
        const colorOf = (slice: { value?: { value?: string } }, fallback: string): string => {
            const v = slice?.value?.value;
            return typeof v === "string" && /^#[\da-f]{3,8}$/i.test(v) ? v : fallback;
        };
        const px = (value: number, min: number, max: number, fallback: number): string => {
            const n = Number(value);
            return `${Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback}px`;
        };
        const fontFamily = (v: string, fallback: string): string => `${(v || fallback).trim()}, "Segoe UI", system-ui, -apple-system, Arial, sans-serif`;

        css("--am-accent", colorOf(s.style.accent, "#14B8A6"));
        css("--am-accent-text", colorOf(s.style.accentText, "#111827"));
        css("--am-bg", colorOf(s.style.background, "#F8FAFC"));
        css("--am-border", colorOf(s.style.borderColor, "#E2E8F0"));
        css("--am-border-width", s.style.border.value ? "1px" : "0px");
        css("--am-radius", px(s.style.radius.value, 0, 30, 14));
        css("--am-shadow", s.style.shadow.value ? "0 1px 2px rgba(15, 23, 42, .04), 0 8px 24px rgba(15, 23, 42, .06)" : "none");
        css("--am-padding", px(s.style.padding.value, 4, 32, 14));
        css("--am-gap", px(s.style.spacing.value, 2, 32, 12));
        this.root.style.fontFamily = fontFamily(s.style.font.value, "Segoe UI");

        const h = s.header;
        css("--am-header", colorOf(h.background, "#1b1740"));
        css("--am-header-text", colorOf(h.titleColor, "#FFFFFF"));
        css("--am-subtitle", colorOf(h.subtitleColor, "#CBD5E1"));
        this.titleElement.textContent = h.title.value?.trim() || "Ask My Model";
        this.titleElement.style.fontFamily = fontFamily(h.titleFont.fontFamily.value, "Segoe UI Semibold");
        this.titleElement.style.fontSize = px(h.titleFont.fontSize.value, 8, 40, 16);
        this.titleElement.style.fontWeight = h.titleFont.bold?.value ? "700" : "500";
        this.titleElement.style.fontStyle = h.titleFont.italic?.value ? "italic" : "normal";
        this.subtitleElement.textContent = h.subtitle.value?.trim() || "";
        this.subtitleElement.hidden = !h.showSubtitle.value || !this.subtitleElement.textContent;
        this.subtitleElement.style.fontSize = px(h.subtitleSize.value, 8, 24, 11);
        this.badge.hidden = !h.showStatus.value;
        this.summaryButton.hidden = !h.showSummary.value;
        this.savedButton.hidden = !h.showSaved.value;
        this.newChatButton.hidden = !h.showNewChat.value;

        const a = s.answers;
        css("--am-answer-bg", colorOf(a.background, "#FFFFFF"));
        css("--am-text", colorOf(a.textColor, "#1b1740"));
        css("--am-muted", colorOf(a.mutedColor, "#5B6B82"));
        css("--am-up", colorOf(a.upColor, "#15803D"));
        css("--am-down", colorOf(a.downColor, "#B91C1C"));
        css("--am-answer-size", px(a.answerFont.fontSize.value, 8, 40, 13));
        css("--am-answer-weight", a.answerFont.bold?.value ? "600" : "400");
        css("--am-answer-font", fontFamily(a.answerFont.fontFamily.value, "Segoe UI"));
        css("--am-bubble-radius", px(a.radius.value, 0, 30, 12));
        css("--am-bubble-width", `${Math.min(100, Math.max(55, Number(a.width.value) || 92))}%`);
        this.root.classList.toggle("am-plain-lists", !a.alignValues.value);
        this.root.classList.toggle("am-no-copy", !a.showCopy.value);
        this.root.classList.toggle("am-no-email", !a.showEmail.value);
        this.root.classList.toggle("am-no-edit", !a.showEdit.value);
        this.root.classList.toggle("am-no-time", !a.showTime.value);
        this.root.classList.toggle("am-no-feedback", !a.showFeedback.value);

        const q = s.questions;
        css("--am-user", colorOf(q.background, "#1b1740"));
        css("--am-user-text", colorOf(q.textColor, "#FFFFFF"));
        css("--am-user-size", px(q.size.value, 8, 32, 13));
        css("--am-user-weight", q.bold.value ? "600" : "400");
        css("--am-user-radius", px(q.radius.value, 0, 30, 14));

        const sg = s.suggestions;
        css("--am-chip-bg", colorOf(sg.background, "#FFFFFF"));
        css("--am-chip-text", colorOf(sg.textColor, "#1b1740"));
        css("--am-chip-border", colorOf(sg.borderColor, "#E2E8F0"));
        css("--am-chip-size", px(sg.size.value, 8, 24, 12));
        this.chips.style.display = sg.show.value ? "" : "none";

        const ib = s.inputBox;
        css("--am-input-bg", colorOf(ib.background, "#FFFFFF"));
        css("--am-input-text", colorOf(ib.textColor, "#1b1740"));
        css("--am-input-border", colorOf(ib.borderColor, "#CBD5E1"));
        css("--am-input-radius", px(ib.radius.value, 0, 30, 22));
        css("--am-input-size", px(ib.size.value, 8, 28, 13));
        this.input.placeholder = ib.placeholder.value?.trim() || DEFAULT_PLACEHOLDER;
        this.input.setAttribute("aria-label", this.input.placeholder);
        const sendStyle = String(ib.sendStyle.value?.value || "icon");
        this.sendButton.dataset.style = sendStyle;
        this.sendText.textContent = ib.sendLabel.value?.trim() || "Send";
        this.sendButton.setAttribute("aria-label", this.sendText.textContent);
        this.sendButton.title = this.sendText.textContent;

        const f = s.footer;
        this.footerText.hidden = !f.show.value;
        this.footerText.textContent = f.footerText.value?.trim() || DEFAULT_FOOTER;
        this.footer.style.fontSize = px(f.size.value, 7, 20, 10);
        this.footer.dataset.align = String(f.align.value?.value || "right");
        css("--am-footer", colorOf(f.textColor, "#5B6B82"));
        css("--am-kpi-size", px(s.charts.kpiSize.value, CHART_LIMITS.kpiSize[0], CHART_LIMITS.kpiSize[1], CHART_LIMITS.kpiSize[2]));
        this.status.classList.toggle("am-status-off", !f.showStatusLine.value);

        // High contrast: the viewer's system colors win.
        const palette = this.host.colorPalette;
        this.root.classList.toggle("am-high-contrast", palette.isHighContrast);
        if (palette.isHighContrast) {
            const fg = palette.foreground.value, bg = palette.background.value, sel = palette.foregroundSelected.value;
            for (const name of ["--am-bg", "--am-header", "--am-answer-bg", "--am-user", "--am-input-bg", "--am-chip-bg", "--am-accent-text"]) css(name, bg);
            for (const name of ["--am-header-text", "--am-subtitle", "--am-text", "--am-user-text", "--am-input-text", "--am-border", "--am-input-border", "--am-muted", "--am-chip-text", "--am-chip-border", "--am-up", "--am-down", "--am-footer"]) css(name, fg);
            css("--am-accent", sel);
            css("--am-border-width", "2px");
        }

        // Size classes: compact under 460 px wide (icons only, full-width cards), mid under 720 px (fewer words in the
        // header, so the title and the account button keep their room), tiny under 340 px,
        // wide from 900 px (a centred reading column); short under 420 px high (tighter spacing).
        const width = options.viewport?.width || 0, height = options.viewport?.height || 0;
        this.root.classList.toggle("am-compact", width > 0 && width < 460);
        this.root.classList.toggle("am-mid", width >= 460 && width < 720);
        this.root.classList.toggle("am-slim", width >= 460 && width < 540);
        this.root.classList.toggle("am-tiny", width > 0 && width < 340);
        this.root.classList.toggle("am-wide", width >= 900);
        this.root.classList.toggle("am-short", height > 0 && height < 420);
        if (this.openMenu) this.placeMenu(this.openMenu.menu, this.openMenu.trigger);

        this.applyWording();
        if (!this.conversationStarted) this.showWelcome();
        // An update without data (some resizes) keeps the fields already known.
        const meta = options.dataViews?.[0]?.metadata;
        const fields = meta ? (meta.columns || []).map(c => String(c.queryName || "")).filter(Boolean).slice(0, 6) : this.boundFields;
        const fieldsChanged = fields.join("|") !== this.boundFields.join("|");
        this.boundFields = fields;
        this.applySamples();
        if (fieldsChanged && fields.length) void this.checkHealth();
        const defaultKey = String(s.periods.defaultPeriod.value?.value || "all");
        if (defaultKey !== this.appliedDefault && !this.periodTouched && this.dataRange) {
            this.appliedDefault = defaultKey;
            this.period = this.presetPeriod(defaultKey as PeriodKey);
        }
        this.renderPeriodBar();
        this.setConnection(this.connection, this.connectionNote);
        refreshCharts();   // charts follow a new viewport even where ResizeObserver is missing
    }

    public getFormattingModel(): powerbi.visuals.FormattingModel {
        return this.formattingSettingsService.buildFormattingModel(this.settings);
    }

    private applyWording(): void {
        const w = this.settings.wording;
        const label = (b: HTMLButtonElement, text: string): void => {
            const span = b.querySelector(".am-button-text");
            if (span) span.textContent = text;
            b.title = text;
            b.setAttribute("aria-label", text);
        };
        label(this.newChatButton, w.newChat.value?.trim() || "New chat");
        label(this.stopButton, w.stop.value?.trim() || "Stop");
        label(this.retryButton, w.retry.value?.trim() || "Try again");
        const summary = w.summaryLabel.value?.trim() || "What changed";
        label(this.summaryButton, summary);
        this.summaryButton.title = `${summary}: key figures compared with the previous period, with the largest increases and decreases`;
    }

    // The header: with Format > Header off, only what viewers need stays (period selector, account) on a bare row.
    private layoutHeader(): void {
        const show = this.settings.header.show.value;
        this.header.classList.toggle("am-header-bare", !show);
        this.header.hidden = !show && this.periodButton.hidden && this.accountBar.hidden && this.retryButton.hidden;
    }

    // "jane.doe@contoso.com" -> "Jane", "CONTOSO\\jdoe" -> "Jdoe"
    private static firstName(raw: string): string {
        let v = String(raw || "").trim();
        if (!v) return "";
        if (v.includes("\\")) v = v.split("\\").pop() || "";
        if (v.includes("@")) v = v.split("@")[0];
        const first = v.split(/[._\-\s]+/).filter(Boolean)[0] || "";
        return first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "";
    }

    private assistantName(): string {
        return this.settings.header.title.value?.trim() || "Ask My Model";
    }

    private welcomeText(): string {
        const own = this.settings.wording.welcome.value?.trim() || "";
        const template = !own || OLD_DEFAULTS.welcome.includes(own) ? DEFAULT_WELCOME : own;
        const text = template.replace(/\{assistant\}/gi, this.assistantName());
        return this.viewerName ? text.replace(/\{name\}/gi, this.viewerName) : text.replace(/,?\s*\{name\}/gi, "").replace(/^(Hi|Hello|Hey)\s*!/i, "$1!");
    }

    private showWelcome(): void {
        if (!this.welcomeBubble) {
            const row = el("div", "am-welcome-row");
            const avatar = el("div", "am-avatar");
            avatar.setAttribute("aria-hidden", "true");
            this.welcomeBubble = el("div", "am-welcome");
            row.append(avatar, this.welcomeBubble);
            this.messages.prepend(row);
        }
        this.welcomeBubble.textContent = this.welcomeText();
        this.placeChips();
    }

    // ------------------------------------------------------------ menus (period, account, suggestions)
    // One open at a time; Escape or a click outside closes it; Tab / Enter / Space work as on any button,
    // and the arrow keys move between the items.
    private toggleMenu(menu: HTMLElement, trigger: HTMLButtonElement): void {
        if (this.openMenu?.menu === menu) { this.closeMenu(true); return; }
        this.closeMenu(false);
        if (menu === this.periodMenu) { this.periodCustom.hidden = true; this.renderPeriodBar(); }
        if (menu === this.accountMenu) this.renderAccountMenu();
        if (menu === this.savedMenu) { this.savedMenu.replaceChildren(el("div", "am-menu-head am-menu-sub", "Loading…")); void this.loadSaved(); }
        menu.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        trigger.classList.add("am-active");
        this.openMenu = { menu, trigger };
        this.placeMenu(menu, trigger);
        this.focusFirst(menu);
    }

    private closeMenu(returnFocus: boolean): void {
        const m = this.openMenu;
        if (!m) return;
        this.openMenu = null;
        m.menu.hidden = true;
        m.trigger.setAttribute("aria-expanded", "false");
        m.trigger.classList.remove("am-active");
        if (m.menu === this.periodMenu) this.periodCustom.hidden = true;
        if (returnFocus && !m.trigger.hidden) m.trigger.focus();
    }

    // Header menus sit under their button but always inside the visual; their height fits what is left below.
    private placeMenu(menu: HTMLElement, trigger: HTMLButtonElement): void {
        const rootBox = this.root.getBoundingClientRect();
        if (menu === this.suggestPop) {
            menu.style.maxHeight = `${Math.max(96, Math.round(this.composer.getBoundingClientRect().top - rootBox.top - 16))}px`;
            return;
        }
        const head = this.header.getBoundingClientRect(), t = trigger.getBoundingClientRect();
        menu.style.right = "8px";
        const width = menu.offsetWidth;
        const right = Math.max(8, Math.min(Math.round(head.right - t.right), Math.round(head.width - width - 8)));
        menu.style.right = `${right}px`;
        menu.style.maxHeight = `${Math.max(120, Math.round(rootBox.bottom - head.bottom - 12))}px`;
    }

    private menuItems(menu: HTMLElement): HTMLElement[] {
        return Array.from(menu.querySelectorAll<HTMLElement>("button, input")).filter(b => !(b as HTMLButtonElement).disabled && b.offsetParent !== null);
    }

    private focusFirst(menu: HTMLElement): void {
        const items = this.menuItems(menu);
        (items.find(b => b.getAttribute("aria-checked") === "true") || items[0])?.focus();
    }

    private moveFocus(menu: HTMLElement, step: number): void {
        const items = this.menuItems(menu).filter(b => b.tagName === "BUTTON");
        if (!items.length) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + step + items.length) % items.length].focus();
    }

    // ------------------------------------------------------------ suggested questions
    private applySamples(): void {
        const own = this.settings.suggestions.list.value?.trim() || "";
        const atDefault = !own || own === DEFAULT_SAMPLES || OLD_DEFAULTS.samples.includes(own);
        // Left at the default in a report the bridge has no word list for: questions built from that report's own model.
        this.renderChips(atDefault && this.modelSuggestions ? this.modelSuggestions : (atDefault ? DEFAULT_SAMPLES : own));
    }

    private renderChips(raw: string): void {
        if (raw === this.renderedSamples) { this.placeChips(); return; }
        this.renderedSamples = raw;
        const questions = raw.split("|").map(q => q.trim()).filter(Boolean).slice(0, 12);
        const label = el("div", "am-chips-label", "Suggestions");
        const buttons = questions.map(q => {
            const chip = button("am-chip");
            chip.append(el("span", "am-chip-text", q), icon("next"));
            chip.title = q;
            chip.addEventListener("click", () => {
                if (this.busy) return;
                this.closeMenu(false);
                this.input.value = q;
                void this.sendQuestion();
            });
            return chip;
        });
        this.sampleCount = buttons.length;
        this.chips.replaceChildren(label, ...buttons);
        this.chips.hidden = buttons.length === 0;
        this.placeChips();
    }

    // Before the first question the suggestions are cards under the welcome message; afterwards they
    // live behind the lightbulb button next to the question box.
    private placeChips(): void {
        if (!this.conversationStarted) {
            this.chips.classList.add("am-chips-open");
            const row = this.welcomeBubble?.parentElement;
            if (row && row.parentElement === this.messages) { if (row.nextSibling !== this.chips) row.after(this.chips); }
            else if (this.chips.parentElement !== this.messages) this.messages.appendChild(this.chips);
            if (this.openMenu?.menu === this.suggestPop) this.closeMenu(false);
        } else {
            this.chips.classList.remove("am-chips-open");
            if (this.chips.parentElement !== this.suggestPop) this.suggestPop.appendChild(this.chips);
        }
        this.suggestButton.hidden = !this.conversationStarted || !this.settings.suggestions.show.value || this.sampleCount === 0;
        if (this.suggestButton.hidden && this.openMenu?.menu === this.suggestPop) this.closeMenu(false);
    }

    private setChipsEnabled(enabled: boolean): void {
        this.chips.querySelectorAll("button").forEach(b => { (b as HTMLButtonElement).disabled = !enabled; });
    }

    // ------------------------------------------------------------ connection
    private setConnection(state: ConnectionState, note: string, quiet = false): void {
        this.connection = state;
        this.connectionNote = note;
        this.badge.dataset.state = state;
        const liveLabel = this.settings.header.statusLabel.value?.trim() || "Live";
        const word = state === "live" ? liveLabel : state === "limited" ? "Not ready" : state === "offline" ? "Offline" : "Connecting";
        this.badge.title = note ? `${word}: ${note}` : word;
        this.badge.setAttribute("aria-label", this.badge.title);
        if (!this.busy && !quiet) {
            if (state === "offline" || state === "limited") this.setStatus(note, state === "offline" ? "error" : "info");
            else if (state === "live" && this.status.dataset.conn === "1") this.setStatus("", "ready");
            this.status.dataset.conn = state === "offline" || state === "limited" ? "1" : "0";
        }
    }

    private async checkHealth(): Promise<void> {
        // (while a question waits for the address, the address is still looked for)
        if (this.healthInFlight || (this.busy && this.serverBase) || this.destroyed || !this.configured) return;
        this.healthInFlight = true;
        await this.sessionReady;
        let sentSession = this.session;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 25000);
        try {
            // (1.25) A Format pane address is used only after it answers as an Ask My Model server: its open /ping
            // gets nothing (no report link, no sign-in), and its answer must be Ask My Model's. Then this server's
            // own saved sign-in (if any) is read back; a sign-in made for another server is never sent here.
            const candidate = this.formatServer;
            if (ADDRESS_IN_FORMAT && candidate && candidate !== this.verifiedServer && !this.connectionProblem) {
                const blocked = await this.webAccessBlocked(`${candidate}/ping`);
                if (blocked) { this.healthMisses = 0; this.setConnection("limited", blocked, true); return; }
                let ok = false;
                try {
                    const r = await fetch(`${candidate}/ping`, { signal: controller.signal, credentials: "omit" });
                    ok = r.ok && isAskMyModelPing(await r.json());
                } catch { ok = false; }
                if (candidate !== this.formatServer) { this.healthAgain = true; return; }   // changed meanwhile
                if (!ok) {
                    // (one missed answer is no wrong address: a server that restarts is back in a few seconds)
                    this.healthMisses += 1;
                    if (this.healthMisses < 3) { window.setTimeout(() => { void this.checkHealth(); }, 4000); return; }
                    this.healthMisses = 0;
                    this.setConnection("offline", `No Ask My Model server answered at ${candidate}. Check Format > Connection > Server address (or the server may be restarting).`, true);
                    return;
                }
                this.verifiedServer = candidate;
                this.session = "";
                this.sessionReady = this.restoreSession().catch(() => undefined);
                await this.sessionReady;
                sentSession = this.session;
                this.watchShared();
                if (this.busy) { this.refreshAfterAnswer = true; return; }   // (the question that waited goes on; the rest is read after it)
            }
            const params: string[] = [];
            // Desktop: the visual's fields say which open report it is in. Service: only its own Report link.
            if (!SERVICE_MODE && this.boundFields.length) params.push(`fields=${encodeURIComponent(this.boundFields.join("|"))}`);
            if (SERVICE_MODE) params.push(`reportLink=${encodeURIComponent(this.reportLink)}`);
            const query = params.length ? `?${params.join("&")}` : "";
            // (Service) nothing is sent without a built-in server address and this visual's own valid Report link:
            // the state is shown on the status dot, and said in full when the viewer asks something.
            const problem = this.connectionProblem;
            if (problem) {
                this.healthMisses = 0;
                this.modelTitle = "";
                this.setConnection("limited", problem, true);
                return;
            }
            const response = await this.send(`${this.healthUrl}${query}`, { signal: controller.signal, headers: this.authHeaders });
            let body: HealthBody = {};
            try { body = await response.json() as HealthBody; } catch { /* not JSON */ }
            if (SERVICE_MODE && response.status === 401) {
                // (only an older server asks for a key: 1.24 answers /health to everyone)
                this.healthMisses = 0;
                this.setConnection("limited", "Request failed: this Ask My Model server is older than this visual. Ask your administrator to update it.");
                return;
            }
            // Too many checks for a moment (the server's limit): nothing has changed, so keep what is shown
            // (connection and sign-in) and look again at the next check.
            if (response.status === 429) { this.healthMisses = 0; return; }
            if (SERVICE_MODE && sentSession !== this.session) { this.healthAgain = true; return; }   // (signed in or out meanwhile)
            if (SERVICE_MODE) this.applySignIn(body.signIn, sentSession);
            const report = SERVICE_MODE ? { state: String(body.report?.state || ""), message: typeof body.report?.message === "string" ? body.report.message : "" } : null;
            const pbi = body.powerBi?.reachable === true;
            const ai = body.ollama?.reachable === true && body.ollama?.modelAvailable === true;
            const warming = body.ollama?.warmup === "pending";
            const range = body.dataRange;
            const latest: LatestPeriods = {};
            for (const key of ["month", "quarter", "year"] as const) {
                const p = body.periods?.[key];
                if (p && isIsoDate(p.from) && isIsoDate(p.to) && typeof p.label === "string") latest[key] = { key, from: p.from, to: p.to, label: p.label };
            }
            if (range && isIsoDate(range.from) && isIsoDate(range.to)) {
                const changed = !this.dataRange || this.dataRange.from !== range.from || this.dataRange.to !== range.to
                    || JSON.stringify(latest) !== JSON.stringify(this.latest);
                this.dataRange = { from: range.from, to: range.to };
                this.latest = latest;
                if (changed) this.onDataRange();
            }
            const title = typeof body.model?.title === "string" ? body.model.title : "";
            // (the viewer's pinned questions for this report, so each answer's pin button shows pin or unpin)
            if (title && title !== this.modelTitle && this.settings.answers.showPin.value) { this.modelTitle = title; void this.loadSaved(); }
            this.modelTitle = title;
            // (the chat this person was having here, when the visual was made again after a page change)
            if (title && !this.chatRestoreTried && (!this.conversationStarted || this.onlyUnsent)) void this.restoreChat();
            const suggestions = body.model && !body.model.familiar ? strings(body.model.suggestions).join(" | ") : "";
            if (suggestions !== this.modelSuggestions) { this.modelSuggestions = suggestions; this.applySamples(); }
            // The server has just started getting this report's model ready (in the background): look again
            // in a few seconds, so the period selector and suggestions appear without waiting for the 30 s check.
            const preparing = body.model?.preparing === true;
            if (preparing && this.preparingTries < 15) {
                this.preparingTries++;
                if (this.preparingTimer !== null) window.clearTimeout(this.preparingTimer);
                this.preparingTimer = window.setTimeout(() => { this.preparingTimer = null; void this.checkHealth(); }, 4000);
            } else if (!preparing) this.preparingTries = 0;
            // Several reports open and nothing in this visual says which one it is in.
            const hintBefore = this.reportHint;
            const openCount = Array.isArray(body.model?.openReports) ? (body.model?.openReports as unknown[]).length : 0;
            this.reportHint = openCount > 1 && typeof body.model?.matchedBy === "string" && /guess/.test(body.model.matchedBy)
                ? "Several reports are open. Put any measure from this report in this visual's \"This report\" field so answers always come from it."
                : "";
            this.healthMisses = 0;
            // (Service) the report's own state first: sign-in needed, access denied, failed, being prepared
            if (report && report.state === "sign_in") this.setConnection("limited", "Authentication required: sign in with your Microsoft account.");
            else if (report && report.state === "denied") this.setConnection("limited", `Report access denied. ${report.message}`.trim());
            else if (report && (report.state === "failed" || report.state === "missing" || report.state === "invalid")) this.setConnection("limited", `Request failed. ${report.message}`.trim());
            else if (response.ok && pbi && ai && !warming) {
                if (preparing) this.setConnection("checking", "Resolving this report's semantic model…");
                else if (report) this.setConnection("live", this.modelTitle ? `Connection ready. Semantic model resolved: ${this.modelTitle}` : "Connection ready.");
                else this.setConnection("live", this.modelTitle ? `Connected to ${this.modelTitle}` : "Connected to this report");
            } else {
                const problems: string[] = [];
                if (!pbi) problems.push(SERVICE_MODE ? "The server can't read this report's data yet." : "The report is not available. Open it in Power BI Desktop.");
                if (!ai || warming) problems.push("The service is starting. This takes about a minute.");
                this.setConnection("limited", problems.join(" ") || "Ask My Model is not ready yet.");
            }
            if (this.reportHint && this.reportHint !== hintBefore && !this.busy) this.setStatus(this.reportHint, "info");
        } catch {
            // Ask My Model restarts by itself after an update (a few seconds): look again before saying it is not running.
            this.healthMisses++;
            if (this.healthMisses < 3) window.setTimeout(() => { void this.checkHealth(); }, 4000);
            else this.setConnection("offline", this.offlineNote());
        } finally {
            window.clearTimeout(timer);
            this.healthInFlight = false;
            if (this.healthAgain) { this.healthAgain = false; window.setTimeout(() => { void this.checkHealth(); }, 0); }
        }
    }

    // Every request to the Ask My Model server goes through here: only to a full https address (Service build), so a
    // request made before the Format pane address has proved itself (serverBase still "") is never sent anywhere.
    private send(url: string, init?: RequestInit): Promise<Response> {
        if (SERVICE_MODE && !/^https:\/\/[^/]/i.test(url)) return Promise.reject(new Error("No server configured"));
        return fetch(url, init);
    }

    // (1.25) Whether Power BI lets this visual reach an address (Format pane addresses are checked at run time):
    // "" = allowed or can't tell; otherwise what to tell the report's author.
    private async webAccessBlocked(url: string): Promise<string> {
        try {
            const svc = (this.host as unknown as { webAccessService?: { webAccessStatus(u: string): Promise<number> } }).webAccessService;
            if (!svc) return "";
            const st = await svc.webAccessStatus(url);
            if (st === 3) return "Your Power BI administrator has blocked this visual from reaching web addresses.";
            if (st === 1 || st === 2) return `Power BI blocks access from this visual to ${url.replace(/\/ping$/, "")}.`;
            return "";
        } catch { return ""; }
    }

    private offlineNote(): string {
        return SERVICE_MODE
            ? "The Ask My Model server is not reachable. Check your internet connection and try again. If the problem continues, contact your Ask My Model administrator. Report author: Format > Connection > Server address must be the server's current address."
            : "Ask My Model isn't running on this computer. It starts when you sign in to Windows; restart the computer or contact your administrator if this continues.";
    }

    // ------------------------------------------------------------ period selector
    // Quick periods are the report's own latest month / quarter / year (from the bridge, which follows a
    // business calendar when the report has one); before the bridge answers, the normal calendar.
    private presetPeriod(key: PeriodKey): Period | null {
        if (!this.dataRange || key === "all" || key === "custom") return null;
        const own = this.latest[key];
        if (own) return { ...own };
        const [y, m] = this.dataRange.to.split("-").map(Number);
        if (key === "month") return { key, from: iso(y, m - 1, 1), to: iso(y, m, 0), label: `${MONTH_NAMES[m - 1]} ${y}` };
        if (key === "quarter") {
            const q = Math.floor((m - 1) / 3);
            return { key, from: iso(y, q * 3, 1), to: iso(y, q * 3 + 3, 0), label: `Q${q + 1} ${y}` };
        }
        return { key, from: iso(y, 0, 1), to: iso(y, 11, 31), label: String(y) };
    }

    private onDataRange(): void {
        if (!this.periodTouched) {
            const key = String(this.settings.periods.defaultPeriod.value?.value || "all") as PeriodKey;
            this.appliedDefault = key;
            this.period = this.presetPeriod(key);
        } else if (this.period && this.period.key !== "custom") {
            this.period = this.presetPeriod(this.period.key); // data refreshed: "latest month" keeps pointing at the latest month
        }
        this.renderPeriodBar();
    }

    // The selector shows only once the server has told the data's date range (and Format > Period selector is on).
    private get periodActive(): boolean { return !!this.dataRange && this.settings.periods.show.value; }

    private renderPeriodBar(): void {
        const enabled = this.periodActive;
        this.periodButton.hidden = !enabled;
        if (!enabled) {
            if (this.openMenu?.menu === this.periodMenu) this.closeMenu(false);
            this.layoutHeader();
            return;
        }
        const range = this.dataRange as DataRange;
        const current = this.period?.key || "all";
        const label = this.period ? this.period.label : "All data";
        this.periodLabel.textContent = label;
        this.periodShort.textContent = this.period ? this.period.label.replace(/^(\w{3}) (\d{2})(\d{2})$/, "$1 $3") : "All";
        this.periodButton.title = `Period: ${label}${this.period ? ` (${niceDate(this.period.from)} to ${niceDate(this.period.to)})` : ""}`;
        this.periodButton.setAttribute("aria-label", this.periodButton.title);
        this.periodButton.disabled = this.busy;
        this.periodButton.classList.toggle("am-filtered", !!this.period);

        const choices: { key: PeriodKey; text: string; hint: string; title: string }[] = [
            { key: "all", text: "All data", hint: "", title: `${niceDate(range.from)} to ${niceDate(range.to)}` }
        ];
        const names: Record<string, string> = { month: "Latest month", quarter: "Latest quarter", year: "Latest year" };
        for (const key of ["month", "quarter", "year"] as PeriodKey[]) {
            const p = this.presetPeriod(key);
            if (p) choices.push({ key, text: names[key], hint: p.label, title: `${niceDate(p.from)} to ${niceDate(p.to)}${p.to > range.to ? ` (data until ${niceDate(range.to)})` : ""}` });
        }
        const custom = this.period?.key === "custom" ? this.period : null;
        if (this.settings.periods.showCustom.value || custom) choices.push({ key: "custom", text: "Custom range…", hint: custom ? custom.label : "", title: "Select dates" });

        const head = el("div", "am-menu-head");
        head.append(el("div", "am-menu-title", "Period"), el("div", "am-menu-sub", `Data from ${monthYear(range.from)} to ${monthYear(range.to)}`));
        const items = choices.map(c => {
            const b = button("am-menu-item am-period-item");
            b.setAttribute("role", "menuitemradio");
            b.setAttribute("aria-checked", String(c.key === current));
            b.dataset.key = c.key;
            b.title = c.title;
            const mark = el("span", "am-menu-check");
            mark.appendChild(icon("check"));
            b.append(mark, el("span", "am-menu-text", c.text), el("span", "am-menu-hint", c.hint));
            b.addEventListener("click", () => {
                if (this.busy) return;
                if (c.key === "custom") { this.openCustom(); return; }
                this.setPeriod(this.presetPeriod(c.key));
            });
            return b;
        });
        const focused = this.periodItems.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
        this.periodItems.replaceChildren(head, ...items);
        if (focused) items.find(b => b.dataset.key === focused)?.focus();   // (an update of Power BI took the keyboard's place in the open menu)
        // a line before "Custom range…"
        const customItem = items.find(b => b.dataset.key === "custom");
        if (customItem) { const sep = el("div", "am-menu-sep"); sep.setAttribute("role", "separator"); customItem.before(sep); }
        this.layoutHeader();
    }

    private openCustom(): void {
        if (!this.dataRange) return;
        const base = this.period || this.presetPeriod("month");
        for (const input of [this.fromInput, this.toInput]) { input.min = this.dataRange.from; input.max = this.dataRange.to; }
        this.fromInput.value = base && base.from >= this.dataRange.from ? base.from : this.dataRange.from;
        this.toInput.value = base && base.to <= this.dataRange.to ? base.to : this.dataRange.to;
        this.periodError.textContent = "";
        this.periodCustom.hidden = false;
        if (this.openMenu?.menu === this.periodMenu) this.placeMenu(this.periodMenu, this.periodButton);
        this.fromInput.focus();
    }

    private applyCustomPeriod(): void {
        const from = this.fromInput.value, to = this.toInput.value;
        const range = this.dataRange;
        const fail = (text: string): void => { this.periodError.textContent = text; };
        if (!isIsoDate(from) || !isIsoDate(to)) { fail("Select both dates."); return; }
        if (from > to) { fail("The start date must be on or before the end date."); return; }
        if (range && (to < range.from || from > range.to)) { fail(`Select dates between ${niceDate(range.from)} and ${niceDate(range.to)}.`); return; }
        const f = range && from < range.from ? range.from : from, t = range && to > range.to ? range.to : to;
        const part = (v: string, withYear: boolean): string => { const [y, m, d] = v.split("-").map(Number); return `${d} ${MONTH_NAMES[m - 1]}${withYear ? ` ${String(y).slice(2)}` : ""}`; };
        const sameYear = f.slice(0, 4) === t.slice(0, 4);
        this.setPeriod({ key: "custom", from: f, to: t, label: f === t ? niceDate(f) : `${part(f, !sameYear)} – ${part(t, true)}` });
    }

    // Changing the period asks the last question again, so the answer on screen matches the selection.
    private setPeriod(period: Period | null): void {
        this.periodTouched = true;
        this.period = period;
        this.closeMenu(true);
        this.renderPeriodBar();
        // (a question being typed stays, and is asked with this period when it is sent)
        if (this.lastAsked && !this.busy && !this.input.value.trim()) {
            this.input.value = this.lastAsked.question;
            void this.sendQuestion(this.lastAsked.plan);
        }
    }

    // ------------------------------------------------------------ hints and problems bar
    private setStatus(text: string, state: StatusState): void {
        if (this.statusTimer !== null) { window.clearTimeout(this.statusTimer); this.statusTimer = null; }
        // A message the viewer closed stays closed while it repeats (the connection check runs every 30 s).
        const show = !!text && text !== this.statusDismissed;
        if (text !== this.statusDismissed) this.statusDismissed = "";
        const now = show ? text : "";   // (written only when it changes: the same words every 30 s were read out every 30 s)
        if (this.statusText.textContent !== now) this.statusText.textContent = now;
        this.status.dataset.state = state;
        this.status.classList.toggle("am-status-empty", !show);
        if (this.statusIcon.dataset.state !== state) this.statusIcon.replaceChildren(icon(state === "error" ? "alert" : state === "done" ? "check" : "info"));
        this.statusIcon.dataset.state = state;
        // Confirmations go away by themselves.
        if (show && state === "done") this.statusTimer = window.setTimeout(() => { this.statusTimer = null; if (this.status.dataset.state === "done") this.setStatus("", "ready"); }, 6000);
    }

    // What a screen reader says next, once; of several in a moment only the last.
    private announce(text: string): void {
        if (this.heardTimer !== null) window.clearTimeout(this.heardTimer);
        this.heard.textContent = "";
        this.heardTimer = window.setTimeout(() => { this.heardTimer = null; this.heard.textContent = text; }, 150);
    }

    // The rows of an answer as a list ("list, 10 items"), after the answer has its pages and folded parts.
    private asLists(bubble: HTMLElement): void {
        bubble.querySelectorAll<HTMLElement>(".am-row").forEach(row => {
            const parent = row.parentElement;
            if (!parent || parent.getAttribute("role") === "list") return;
            let list = row.previousElementSibling as HTMLElement | null;
            if (!list || !list.classList.contains("am-rows")) { list = el("div", "am-rows"); list.setAttribute("role", "list"); row.before(list); }
            list.append(row);
        });
    }

    private fitInput(): void {
        // empty: one line (a long hint text must not make the box taller)
        if (!this.input.value) { this.input.style.height = ""; return; }
        this.input.style.height = "auto";
        this.input.style.height = `${Math.min(120, this.input.scrollHeight)}px`;
    }

    private scrollToEnd(): void { this.messages.scrollTop = this.messages.scrollHeight; }
    // Scrolled just enough to see all of a card (its lower part when it is taller than the view).
    private showWhole(card: HTMLElement): void {
        const m = this.messages, box = card.getBoundingClientRect(), view = m.getBoundingClientRect();
        if (box.bottom > view.bottom - 8) m.scrollTop += box.bottom - view.bottom + 8;
        else if (box.top < view.top + 8) m.scrollTop += box.top - view.top - 8;
    }

    // A finished answer: when it is taller than the view, show it from its question down (people read
    // from the top); otherwise scroll to the end. Charts size themselves a frame later, so wait for it.
    private reveal(bubble: HTMLElement): void {
        window.requestAnimationFrame(() => {
            const m = this.messages;
            const anchor = bubble.previousElementSibling?.classList.contains("am-user-row") ? bubble.previousElementSibling as HTMLElement : bubble;
            const target = m.scrollTop + anchor.getBoundingClientRect().top - m.getBoundingClientRect().top - 8;
            m.scrollTop = m.scrollHeight - target <= m.clientHeight ? m.scrollHeight : target;
        });
    }

    // ------------------------------------------------------------ messages
    // One line of an answer. Lists ("1. Route 7 — 4,200 (12%)", "• Aug 2026: 1.2M") become rows with the
    // value lined up on the right; increases and decreases are colored; headings and notes are styled.
    private renderLine(line: string): HTMLElement {
        if (!line.trim()) return el("div", "am-space");
        // "1. Route 7 — 4,200", "1. Route 7: …", or a numbered name with no value ("1. AJINA SAMBOSA" in
        // "which items have no sales"): all are list rows, so long lists page with Next / Previous.
        const ranked = line.match(/^(\d+)\.\s(.+)\s—\s(.+)$/) || line.match(/^(\d+)\.\s(.+?):\s(.+)$/) || line.match(/^(\d+)\.\s(.+)()$/);
        // ("• Name: value" is a row; a bullet holding a sentence, "• Good returns: buyback items taken back...", is text)
        const bullet = ranked ? null : (m => (m && m[2].length <= 60 ? m : null))(line.match(/^•\s(.+?):\s(.+)$/));
        if (ranked || bullet) {
            const row = el("div", "am-line am-row");
            row.setAttribute("role", "listitem");
            row.dataset.text = line;
            const value = ranked ? ranked[3] : (bullet as RegExpMatchArray)[2];
            row.append(el("span", "am-rank", ranked ? `${ranked[1]}.` : "•"), el("span", "am-name", ranked ? ranked[2] : (bullet as RegExpMatchArray)[1]));
            // "• Wastage amount: 1.2M, up 5%": a rise in a figure whose rise is bad is shown in the bad color
            const named = (bullet ? bullet[1] : ranked ? ranked[2] : "").trim().toLowerCase();
            if (this.lowerBetter.has(named)) row.classList.add("am-lower-better");
            else if (this.higherBetter.has(named)) row.classList.add("am-higher-better");
            const moves = /[▲▼]/.test(value) ? value.split(" · ") : [];
            const v = el("span", "am-value", moves.length ? "" : value);
            // "▲ 97.2K, 11% · ▼ 29.3K, 4.2%": each change in its own color; a rise in returns or wastage is the bad one
            moves.forEach((part, i) => {
                const figure = (this.moveFigures.length === moves.length ? this.moveFigures[i] : "").toLowerCase();
                const m = el("span", `am-move ${this.lowerBetter.has(figure) ? "am-lower-better" : "am-higher-better"}`, part);
                if (/^▲|^new,/.test(part)) m.classList.add("am-up"); else if (/^▼/.test(part)) m.classList.add("am-down");
                v.append(...(i ? [document.createTextNode(" · ")] : []), m);
            });
            if (moves.length) { /* colored above */ } else if (/\bup\b|\(\+\d|^\+/.test(value)) v.classList.add("am-up");
            else if (/\bdown\b|\(−\d|^−|below by/.test(value)) v.classList.add("am-down");
            row.append(v);
            return row;
        }
        if (/^Note:\s/.test(line)) return el("div", "am-line am-note", line.replace(/^Note:\s*/, ""));
        if (/^…and [\d,]+ more/.test(line)) return el("div", "am-line am-more", line);
        if (/^Worked out from:/.test(line)) return el("div", "am-line am-source", line);
        const figures = line.match(/^Change by .+? · (.+):$/);
        if (figures) this.moveFigures = figures[1].split(" | ").map(x => x.trim());
        if (/:$/.test(line) && line.length < 90) return el("div", "am-line am-subhead", line.replace(/:$/, ""));
        return el("div", "am-line", line);
    }

    private addUserMessage(text: string): HTMLElement {
        const row = el("div", "am-user-row");
        const bubble = el("div", "am-message am-user", text);
        bubble.setAttribute("role", "group");
        bubble.setAttribute("aria-label", "You asked");
        // Copy and Edit for your own question: icons that show on hover or keyboard focus
        // (each can be hidden in Format > Answers > Copy and share).
        const actions = el("div", "am-user-actions");
        actions.setAttribute("role", "group");
        actions.setAttribute("aria-label", "Your question");
        const copy = iconButton("am-share-btn am-share-copy", "copy", "Copy this question");
        copy.addEventListener("click", () => { void this.copyQuestion(copy, bubble, text); });
        const edit = iconButton("am-share-btn am-share-edit", "edit", "Edit this question");
        edit.addEventListener("click", () => this.editQuestion(text));
        actions.append(copy, edit);
        row.append(actions, bubble);
        this.messages.append(row);
        this.scrollToEnd();
        return bubble;
    }

    private async copyQuestion(b: HTMLButtonElement, bubble: HTMLElement, text: string): Promise<void> {
        if (await copyText(text)) { this.flash(b, "Copied"); return; }
        const selection = window.getSelection();
        const node = bubble.firstChild;
        if (selection && node) {
            const range = document.createRange();
            range.selectNodeContents(node);
            selection.removeAllRanges();
            selection.addRange(range);
        }
        this.setStatus("Press Ctrl+C to copy the selected question.", "info");
    }

    // The question goes back in the box, ready to change and send again (the earlier answer stays).
    private editQuestion(text: string): void {
        this.input.value = text;
        this.fitInput();
        this.input.focus();
        this.input.setSelectionRange(text.length, text.length);
    }

    private addAnswer(text: string, kind: "answer" | "error" = "answer"): HTMLElement {
        const bubble = el("div", `am-message am-assistant${kind === "error" ? " am-error" : ""}`);
        bubble.setAttribute("role", "group");
        bubble.setAttribute("aria-label", kind === "error" ? "Problem" : "Answer");
        const body = el("div", "am-answer");
        let lead = true;
        for (const line of text.split("\n")) {
            const node = this.renderLine(line);
            // The first paragraph is the answer itself: shown a little stronger.
            if (lead && node.classList.contains("am-line") && !node.classList.contains("am-row") && !node.classList.contains("am-subhead") && !node.classList.contains("am-note")) node.classList.add("am-lead");
            if (!line.trim()) lead = false;
            body.appendChild(node);
        }
        if (kind === "error") {
            const mark = el("span", "am-error-icon");
            mark.appendChild(icon("alert"));
            bubble.appendChild(mark);
        }
        bubble.appendChild(body);
        this.announce(Array.from(body.querySelectorAll(".am-lead")).map(x => x.textContent || "").join(" ") || text.split("\n").find(x => x.trim()) || "");
        window.setTimeout(() => this.asLists(bubble), 0);
        this.messages.appendChild(bubble);
        this.scrollToEnd();
        return bubble;
    }

    private chartOptions(): ChartOptions {
        const c = this.settings.charts;
        const palette = this.host.colorPalette;
        const colorOf = (slice: { value?: { value?: string } }, fallback: string): string => {
            const v = slice?.value?.value;
            return typeof v === "string" && /^#[\da-f]{3,8}$/i.test(v) ? v : fallback;
        };
        const hc = palette.isHighContrast;
        const custom = String(c.colorSource.value?.value || "theme") === "custom";
        const main = hc ? palette.foreground.value : custom ? colorOf(c.mainColor, "#4c3fd6") : this.themeMain;
        const pie = String(c.pies.value?.value || "small");
        const kv = String(c.kpiValue.value?.value || "both");
        const legendValues = String(c.donutLegendValues.value?.value || "percent");
        // a saved number outside the allowed range is brought back into it
        const num = (v: unknown, [lo, hi, fallback]: readonly [number, number, number]): number => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback; };
        return {
            main,
            context: hc ? palette.foregroundSelected.value : colorOf(c.otherColor, "#A3A3A3"),
            // Slices follow the member (the same route keeps its color), in the report theme's colors.
            sliceColor: (label: string) => (hc ? palette.foreground.value : palette.getColor(`slice: ${label}`).value),
            highContrast: hc,
            surface: hc ? palette.background.value : colorOf(this.settings.answers.background, "#FFFFFF"),
            pieMode: (hc ? "never" : ["small", "shares", "never"].includes(pie) ? pie : "small") as PieMode,   // (high contrast: one ink, no slices to tell apart)
            kpiValue: (["both", "short", "full"].includes(kv) ? kv : "both") as KpiValue,
            maxBars: num(c.maxBars.value, CHART_LIMITS.maxBars),
            showValues: c.showValues.value !== false,
            lineHeight: num(c.lineHeight.value, CHART_LIMITS.lineHeight),
            donut: {
                labels: c.donutLabels.value === true,
                legendValues: (["percent", "value", "both"].includes(legendValues) ? legendValues : "percent") as LegendValues,
                legendBottom: String(c.donutLegend.value?.value || "right") === "bottom",
                inner: num(c.donutInner.value, CHART_LIMITS.donutInner) / 100
            },
            gauge: {
                color: hc ? palette.foreground.value : custom ? colorOf(c.gaugeColor, main) : main,
                target: hc ? palette.foregroundSelected.value : colorOf(c.targetColor, "#1b1740"),
                minMax: c.gaugeMinMax.value !== false
            },
            trend: { points: c.showPoints.value === true, areaOpacity: num(c.areaOpacity.value, CHART_LIMITS.areaOpacity) / 100 },
            ribbonMax: num(c.ribbonMax.value, CHART_LIMITS.ribbonMax),
            gantt: { rowHeight: num(c.ganttRowHeight.value, CHART_LIMITS.ganttRowHeight), progress: c.ganttProgress.value !== false },
            treePercent: c.treePercent.value !== false,
            allow: { ...this.allowedCharts(), ...(hc ? { ribbon: false } : {}) },
            tooltip: this.tooltip
        };
    }

    // Chart types switched on in Format > Charts > "Chart types the assistant may use".
    private allowedCharts(): ChartOptions["allow"] {
        const c = this.settings.charts;
        return { area: c.allowArea.value !== false, gauge: c.allowGauge.value !== false, ribbon: c.allowRibbon.value !== false, gantt: c.allowGantt.value !== false, tree: c.allowTree.value !== false, donut: c.allowDonut.value !== false, column: c.allowColumn.value !== false, waterfall: c.allowWaterfall.value !== false };
    }
    // Sent with every question, so the bridge only picks chart types this visual draws and allows.
    private chartTypes(): string[] {
        const allow = this.allowedCharts() as unknown as Record<string, boolean>;
        if (this.host.colorPalette.isHighContrast) allow.ribbon = allow.donut = false;   // (told apart by color only)
        // a donut asked for by name can be drawn only when donuts are on and not set to "Never"
        if (String(this.settings.charts.pies.value?.value || "small") === "never") allow.donut = false;
        return CHART_TYPES.filter(t => allow[t] !== false);
    }

    // A chart of the answer. For lists, the chart and the list are two views of the same answer
    // (a small Chart / List switch next to the chart's title); one value gets KPI tiles instead of
    // repeating it as a text line.
    // startList: the question asked for a table ("... as a table"): the list shows first.
    private addChart(bubble: HTMLElement, read: ChartSpec | null, startList = false, drill: Drill | null = null): void {
        if (!read || !this.settings.charts.show.value) return;
        const body = bubble.querySelector(".am-answer");
        if (!body) return;
        const options: ChartOptions = drill ? { ...this.chartOptions(), pickable: (label: string) => Object.prototype.hasOwnProperty.call(drill.members, label),
            onPick: (label: string, from: HTMLElement) => this.showDrill(bubble, drill, label, from) } : this.chartOptions();
        const spec = fallbackSpec(read, options.allow);   // a type switched off: a simpler chart or none
        if (!spec) return;
        if (options.highContrast && "series" in spec && spec.series.length > 1) return;   // (one ink: the list tells them apart)
        const chart = renderChart(spec, options);
        if (!chart) return;
        bubble.classList.add("am-has-chart");
        if (drill && chart.querySelector(".am-pickable")) chart.appendChild(el("div", "am-drill-hint", `Select ${/^[aeiou]/i.test(drill.noun || "bar") ? "an" : "a"} ${drill.noun || "bar"} to drill down`));
        if (spec.type === "kpi") {
            // the tiles take the place of the lines they repeat (so a note stays under the number)
            let place: Element | null = null;
            for (const t of spec.tiles || []) {
                const full = t.full || t.value;
                body.querySelectorAll(".am-line").forEach(line => {
                    if ((line.textContent || "").trim() !== `${t.label}: ${full}`) return;
                    if (!place) { place = line; return; }
                    line.remove();
                });
            }
            const at = place as Element | null;
            if (at) at.replaceWith(chart);
            else body.appendChild(chart);
            return;
        }
        const kids = Array.from(body.children) as HTMLElement[];
        const startAt = kids.findIndex((k, i) => k.classList.contains("am-row") || k.classList.contains("am-page")
            || (k.classList.contains("am-subhead") && !!kids[i + 1] && (kids[i + 1].classList.contains("am-row") || kids[i + 1].classList.contains("am-page"))));
        if (startAt < 0) { body.appendChild(chart); return; }
        const listView = el("div", "am-view am-list-view");
        const chartView = el("div", "am-view am-chart-view");
        chartView.appendChild(chart);
        const bar = el("div", "am-view-bar");
        const title = chart.querySelector(".am-chart-title");
        const barTitle = el("div", "am-view-title", title?.textContent || "");
        title?.remove();
        const switcher = el("div", "am-view-switch");
        switcher.setAttribute("role", "group");
        switcher.setAttribute("aria-label", "Show the answer as");
        const mk = (text: string): HTMLButtonElement => { const b = button("am-view-btn", text); switcher.appendChild(b); return b; };
        const chartBtn = mk("Chart"), listBtn = mk("List");
        bar.append(barTitle, switcher);
        kids[startAt].before(bar, chartView, listView);
        for (const k of kids.slice(startAt)) listView.appendChild(k);
        const show = (asChart: boolean): void => {
            chartView.hidden = !asChart; listView.hidden = asChart;
            barTitle.style.visibility = asChart ? "" : "hidden";
            chartBtn.setAttribute("aria-pressed", String(asChart)); listBtn.setAttribute("aria-pressed", String(!asChart));
            this.tooltip.hide();
            if (asChart) refreshCharts();   // a chart first shown now gets drawn to its width
        };
        chartBtn.addEventListener("click", () => show(true));
        listBtn.addEventListener("click", () => show(false));
        show(!startList && String(this.settings.charts.startWith.value?.value || "chart") !== "list");
    }

    // "Explain": the extra figures and how the answer was worked out (written by the bridge from the
    // query results; the AI never sees them). Hidden until asked for, unless set to always open.
    private addExplain(bubble: HTMLElement, details: string[], open: boolean): void {
        if (!details.length || !this.settings.answers.showExplain.value) return;
        const label = this.settings.answers.explainLabel.value?.trim() || "Explain";
        const b = button("am-explain");
        const panel = el("div", "am-details");
        const id = `am-details-${++Visual.detailsCount}`;
        panel.id = id;
        b.setAttribute("aria-controls", id);
        b.append(icon("chevron"), el("span", "", label));
        for (const line of details) panel.appendChild(this.renderLine(line));
        const set = (on: boolean): void => {
            panel.hidden = !on;
            b.setAttribute("aria-expanded", String(on));
            b.classList.toggle("am-open", on);
        };
        b.addEventListener("click", () => { set(panel.hidden); if (!panel.hidden) panel.scrollIntoView({ block: "nearest" }); });
        set(open || this.settings.answers.openExplain.value);
        const box = el("div", "am-explain-box");
        box.append(b, panel);
        bubble.append(box);
    }

    // Long results: the listed rows + the "...and N more" line become pages (First / Prev / Next / Last).
    private addPager(bubble: HTMLElement, more: string[], hasSuggestions: boolean): void {
        const marker = bubble.querySelector(".am-answer .am-more");
        if (!marker) return;
        const narrowHint = hasSuggestions ? "select a suggestion below to group or filter the list" : "narrow the question to an area, route or year";
        const listed: HTMLElement[] = [];
        let prev = marker.previousElementSibling as HTMLElement | null;
        while (prev && prev.classList.contains("am-row")) { listed.unshift(prev); prev = prev.previousElementSibling as HTMLElement | null; }
        const heading = prev && prev.classList.contains("am-subhead") ? prev : null;
        const remaining = Number((marker.textContent || "").replace(/^…and ([\d,]+).*$/, "$1").replace(/,/g, "")) || more.length;
        const total = listed.length + remaining;
        if (!listed.length || !more.length) {
            marker.textContent = `…and ${remaining.toLocaleString("en-US")} more. To see them, ${narrowHint}.`;
            return;
        }
        const lines = listed.map(x => x.dataset.text || x.textContent || "").concat(more);
        const pageSize = listed.length;
        const loaded = lines.length;
        const pages = Math.ceil(loaded / pageSize);
        const headingText = heading?.textContent || "";
        const page = el("div", "am-page");
        page.setAttribute("role", "list");
        listed[0].before(page);
        listed.forEach(x => x.remove());
        const nav = el("div", "am-pager");
        const mk = (text: string, title: string): HTMLButtonElement => {
            const b = button("am-page-btn", text);
            b.title = title; b.setAttribute("aria-label", title);
            nav.appendChild(b);
            return b;
        };
        const first = mk("«", "First page"), back = mk("‹", "Previous page");
        const info = el("span", "am-page-info");
        info.setAttribute("aria-live", "polite");
        nav.appendChild(info);
        const next = mk("›", "Next page"), last = mk("»", "Last page");
        marker.replaceWith(nav);
        if (loaded < total) nav.after(el("div", "am-line am-source", `Only the first ${loaded.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} were loaded. To see the rest, ${narrowHint}.`));
        let current = 0;
        const lower = this.lowerBetter, higher = this.higherBetter, figures = this.moveFigures;   // (of this answer, also when a newer one is on the screen)
        const show = (n: number): void => {
            current = Math.max(0, Math.min(pages - 1, n));
            const from = current * pageSize, to = Math.min(loaded, from + pageSize);
            const now = [this.lowerBetter, this.higherBetter, this.moveFigures] as const;
            [this.lowerBetter, this.higherBetter, this.moveFigures] = [lower, higher, figures];
            const pressed = document.activeElement;
            page.replaceChildren(...lines.slice(from, to).map(t => this.renderLine(t)));
            [this.lowerBetter, this.higherBetter, this.moveFigures] = now;
            info.textContent = `${(from + 1).toLocaleString("en-US")}–${to.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
            if (heading) heading.textContent = current === 0 ? headingText
                : headingText.replace(/^(First|Top|Bottom) \d+/, (_m, w: string) => `${w === "First" ? "Rows" : w} ${from + 1}–${to}`);
            first.disabled = back.disabled = current === 0;
            next.disabled = last.disabled = current === pages - 1;
            if (pressed instanceof HTMLButtonElement && pressed.disabled) (current === 0 ? next : back).focus({ preventScroll: true });   // (the button just used is off now)
        };
        first.addEventListener("click", () => show(0));
        back.addEventListener("click", () => show(current - 1));
        next.addEventListener("click", () => show(current + 1));
        last.addEventListener("click", () => show(pages - 1));
        show(0);
    }

    // One-click next questions suggested by the bridge (group at a higher level, filter, the other end of a ranking).
    private addFollowUps(bubble: HTMLElement, followUps: FollowUp[], title = ""): void {
        if (!followUps.length) return;
        const box = el("div", "am-followups");
        box.appendChild(el("div", "am-followups-label", title.trim().replace(/:$/, "") || "Related questions"));
        for (const f of followUps) {
            const chip = button("am-chip am-followup", f.label);
            chip.title = f.label;
            chip.addEventListener("click", () => {
                if (this.busy) return;
                this.input.value = f.question?.trim() || f.label;
                void this.sendQuestion(f.plan);
            });
            box.appendChild(chip);
        }
        bubble.appendChild(box);
    }

    // "Answered in 3.4 s" (the server's own timing), muted, at the bottom of the card.
    private addMeta(bubble: HTMLElement, totalMs: unknown): void {
        const ms = Number(totalMs);
        if (!Number.isFinite(ms) || ms <= 0) return;
        bubble.appendChild(el("div", "am-meta", `Answered in ${duration(ms)}`));
    }

    // ------------------------------------------------------------ copy, email
    // The answer's text with every loaded list row (the screen shows them a page at a time).
    private fullLines(r: AnswerRecord): string[] {
        const lines = r.answer.split("\n");
        const at = lines.findIndex(l => /^…and [\d,]+ more/.test(l));
        if (at >= 0 && r.more.length) {
            const remaining = Number((lines[at].match(/^…and ([\d,]+)/)?.[1] || "0").replace(/,/g, ""));
            const rest = remaining - r.more.length;
            lines.splice(at, 1, ...r.more, ...(rest > 0 ? [`…and ${rest.toLocaleString("en-US")} more`] : []));
        }
        return lines;
    }

    private reportName(): string { return this.modelTitle || "Power BI report"; }

    // The card's top row: the period the answer covers on the left, Copy / Email icons on the right.
    private addCardHead(bubble: HTMLElement, record: AnswerRecord, periodTag: string): void {
        const head = el("div", "am-card-head");
        if (periodTag) {
            const tag = el("span", "am-answer-period");
            tag.title = `Answer for ${periodTag}`;
            tag.append(icon("calendar"), el("span", "", periodTag));
            head.appendChild(tag);
        }
        const bar = el("div", "am-share");
        bar.setAttribute("role", "group");
        bar.setAttribute("aria-label", "Copy or share this answer");
        const mk = (kind: string, iconName: string, title: string, run: (b: HTMLButtonElement) => void): void => {
            const b = iconButton(`am-share-btn am-share-${kind}`, iconName, title);
            b.addEventListener("click", () => run(b));
            bar.appendChild(b);
        };
        if (record.requestId) {
            const rated = (b: HTMLButtonElement, rating: "up" | "down"): void => {
                bar.querySelectorAll(".am-share-up, .am-share-down").forEach(x => { x.classList.remove("am-chosen"); x.setAttribute("aria-pressed", "false"); });
                b.classList.add("am-chosen"); b.setAttribute("aria-pressed", "true");
                void this.sendRating(record.requestId as string, rating, "").then(ok => {
                    if (!ok) { b.classList.remove("am-chosen"); b.setAttribute("aria-pressed", "false"); this.setStatus("Feedback couldn't be sent. Try again.", "info"); return; }
                    this.flash(b, rating === "up" ? "Thanks" : "Noted");
                    if (rating === "down") this.askWhy(bubble, record.requestId as string); else bubble.querySelector(".am-why")?.remove();
                });
            };
            mk("up", "up", "Helpful", b => rated(b, "up"));
            mk("down", "down", "Not helpful", b => rated(b, "down"));
            bar.querySelectorAll(".am-share-up, .am-share-down").forEach(x => x.setAttribute("aria-pressed", "false"));
        }
        if (record.canPin && this.settings.answers.showPin.value) {
            // pin, or unpin when it is pinned already (from this answer, another one, or the Saved menu)
            mk("pin", "pin", "", b => {
                const was = this.pinned.has(Visual.pinKey(record.question));
                void this.changeSaved(was ? "unpin" : "pin", { question: record.question, ...(record.plan ? { plan: record.plan } : {}) }).then(ok => { if (ok) this.flash(b, was ? "Unpinned" : "Pinned"); });
            });
            const pin = bar.querySelector(".am-share-pin") as HTMLButtonElement;
            pin.dataset.question = Visual.pinKey(record.question);
            this.showPinState(pin);
        }
        mk("copy", "copy", "Copy this answer", b => { void this.copyAnswer(b, bubble, record); });
        mk("email", "mail", "Email this answer (opens Outlook)", () => this.emailAnswer(record));
        head.appendChild(bar);
        if (!periodTag) head.classList.add("am-card-head-plain");
        bubble.prepend(head);
    }

    // ------------------------------------------------------------ helpful / not helpful (bridge feedback.js)
    private async sendRating(requestId: string, rating: "up" | "down", reason: string): Promise<boolean> {
        try {
            const r = await this.send(`${this.serverBase}/api/feedback`, { method: "POST", headers: { "Content-Type": "application/json", ...this.authHeaders },
                body: JSON.stringify({ requestId, rating, ...(reason ? { reason } : {}) }) });
            return r.ok;
        } catch { return false; }
    }
    // After "not helpful": what was wrong, in one tap (optional). It goes to the report owner's feedback report.
    private askWhy(bubble: HTMLElement, requestId: string): void {
        bubble.querySelector(".am-why")?.remove();
        const box = el("div", "am-why");
        box.setAttribute("role", "group");
        box.setAttribute("aria-label", "What went wrong?");
        box.appendChild(el("span", "am-why-label", "What went wrong?"));
        for (const reason of ["Wrong numbers", "Misunderstood", "Wrong chart", "Too slow", "Not useful"]) {
            const b = button("am-chip am-why-chip", reason);
            b.addEventListener("click", () => {
                void this.sendRating(requestId, "down", reason.toLowerCase()).then(ok => {
                    box.replaceChildren(el("span", "am-why-label", ok ? "Feedback sent to the report owner." : "Feedback couldn't be sent. Try again."));
                    if (ok) window.setTimeout(() => box.remove(), 2500);
                });
            });
            box.appendChild(b);
        }
        const meta = bubble.querySelector(".am-meta");
        if (meta) meta.before(box); else bubble.appendChild(box);
    }

    // ------------------------------------------------------------ pinned and recent questions (bridge saved-questions.js)
    private static pinKey(question: string): string { return question.replace(/\s+/g, " ").trim().toLowerCase(); }
    // An answer's pin button: filled with "Unpin" when its question is pinned.
    private showPinState(b: HTMLButtonElement): void {
        const on = this.pinned.has(b.dataset.question || "");
        b.classList.toggle("am-chosen", on);
        b.setAttribute("aria-pressed", String(on));
        b.title = on ? "Unpin this question" : "Pin this question (Saved questions menu)";
        b.setAttribute("aria-label", b.title);
    }
    private notePinned(lists: SavedLists | null): void {
        if (!lists || lists.available === false) return;
        this.pinned = new Set(savedList(lists.pinned).map(p => Visual.pinKey(p.question)));
        this.root.querySelectorAll<HTMLButtonElement>(".am-share-pin").forEach(b => this.showPinState(b));
    }
    private async loadSaved(): Promise<void> {
        let lists: SavedLists | null = null;
        const asked = this.session, report = this.savedReportKey;
        try {
            const r = await this.send(`${this.serverBase}/api/saved?report=${encodeURIComponent(this.savedReportKey)}`, { headers: this.authHeaders });
            if (r.ok) lists = await r.json() as SavedLists;
        } catch { lists = null; }
        if (asked !== this.session || report !== this.savedReportKey) return;
        this.notePinned(lists);
        if (this.openMenu?.menu === this.savedMenu) this.renderSaved(lists);
    }
    private renderSaved(lists: SavedLists | null): void {
        const items: HTMLElement[] = [];
        if (!lists) items.push(el("div", "am-menu-head am-menu-sub", "Saved questions couldn't be loaded. Try again later."));
        else if (lists.available === false) items.push(el("div", "am-menu-head am-menu-sub", SERVICE_MODE ? "Sign in to keep your pinned and recent questions." : "Saved questions are not available here."));
        else {
            const pinned = savedList(lists.pinned), recent = savedList(lists.recent);
            const section = (title: string, list: SavedQuestion[], isPinned: boolean): void => {
                items.push(el("div", "am-menu-head am-menu-sub am-saved-title", title));
                if (!list.length) { items.push(el("div", "am-saved-empty", isPinned ? "Pin a question to keep it here." : "Your recent questions appear here.")); return; }
                for (const q of list) {
                    const row = el("div", "am-saved-row");
                    const ask = button("am-menu-item am-saved-ask");
                    ask.setAttribute("role", "menuitem");
                    ask.append(icon(isPinned ? "pin" : "retry"), el("span", "am-menu-text", q.question));
                    ask.title = q.question;
                    ask.addEventListener("click", () => {
                        if (this.busy) return;
                        this.closeMenu(false);
                        this.input.value = q.question;
                        void this.sendQuestion(q.plan);
                    });
                    const toggle = iconButton(`am-saved-toggle${isPinned ? " am-saved-unpin" : ""}`, isPinned ? "close" : "pin", isPinned ? "Unpin" : "Pin");
                    if (isPinned) toggle.append(el("span", "am-saved-toggle-text", "Unpin"));
                    toggle.addEventListener("click", () => { void this.changeSaved(isPinned ? "unpin" : "pin", q).then(ok => { if (ok) void this.loadSaved(); }); });
                    row.append(ask, toggle);
                    items.push(row);
                }
            };
            section("Pinned", pinned, true);
            items.push(Object.assign(el("div", "am-menu-sep"), { role: "separator" }));
            section("Recent", recent, false);
        }
        this.savedMenu.replaceChildren(...items);
        if (this.openMenu?.menu === this.savedMenu) { this.placeMenu(this.savedMenu, this.savedButton); this.focusFirst(this.savedMenu); }
    }
    private async changeSaved(action: "pin" | "unpin" | "forget", q: SavedQuestion): Promise<boolean> {
        const asked = this.session, report = this.savedReportKey;
        try {
            const r = await this.send(`${this.serverBase}/api/saved`, { method: "POST", headers: { "Content-Type": "application/json", ...this.authHeaders },
                body: JSON.stringify({ action, question: q.question, ...(q.plan ? { plan: q.plan } : {}), report: this.savedReportKey }) });
            if (r.ok) {
                const lists = await r.json().catch(() => null) as SavedLists | null;
                if (asked !== this.session || report !== this.savedReportKey) return false;
                this.notePinned(lists);
                return true;
            }
            const body = await r.json().catch(() => null) as { error?: unknown } | null;
            this.setStatus(typeof body?.error === "string" ? body.error : "The change couldn't be saved. Try again.", "info");
        } catch { this.setStatus("The change couldn't be saved. Ask My Model is not reachable.", "info"); }
        return false;
    }

    // ------------------------------------------------------------ click a bar to look inside it (bridge drill.js)
    private showDrill(bubble: HTMLElement, drill: Drill, label: string, from: HTMLElement): void {
        const value = drill.members[label];
        if (value === undefined) return;
        let box = bubble.querySelector<HTMLElement>(".am-drill");
        if (!box) {
            box = el("div", "am-drill");
            box.setAttribute("role", "group");
            const chart = bubble.querySelector(".am-chart-view") || bubble.querySelector(".am-chart");
            if (chart) chart.after(box); else bubble.appendChild(box);
        }
        bubble.querySelectorAll(".am-pickable.am-picked").forEach(x => x.classList.remove("am-picked"));
        from.classList.add("am-picked");
        box.setAttribute("aria-label", `Drill down: ${label}`);
        const close = iconButton("am-drill-close", "close", "Close");
        close.addEventListener("click", () => { box?.remove(); from.classList.remove("am-picked"); from.focus(); });
        box.replaceChildren(el("span", "am-drill-label", `${label}:`), ...drill.options.map(o => {
            const b = button("am-chip am-drill-option", o.label);
            const question = o.question.split(drill.placeholder).join(label);
            b.title = question;
            b.addEventListener("click", () => {
                if (this.busy) return;
                const plan = JSON.parse(JSON.stringify(o.plan)) as { filters: Array<Record<string, unknown>> };
                plan.filters[drill.slot] = { ...plan.filters[drill.slot], value };
                this.input.value = question;
                void this.sendQuestion(plan as unknown as Record<string, unknown>);
            });
            return b;
        }), close);
        (box.querySelector(".am-drill-option") as HTMLElement | null)?.focus();
    }

    // Brief confirmation on an icon button: a check and a small label ("Copied").
    private flash(b: HTMLButtonElement, text: string): void {
        if (b.dataset.flash) return;   // (pressed again while it says so)
        const before = b.querySelector("svg");
        const title = b.title;
        b.dataset.flash = text;
        this.announce(text);
        b.classList.add("am-done");
        b.title = text;
        const check = icon("check");
        if (before) before.replaceWith(check);
        window.setTimeout(() => { if (before) check.replaceWith(before); b.classList.remove("am-done"); b.title = title; delete b.dataset.flash; }, 1600);
    }

    private async copyAnswer(b: HTMLButtonElement, bubble: HTMLElement, record: AnswerRecord): Promise<void> {
        if (await copyText(this.fullLines(record).join("\n"))) { this.flash(b, "Copied"); return; }
        // Copying blocked here: select the answer so Ctrl+C copies it.
        const body = bubble.querySelector(".am-answer");
        const selection = window.getSelection();
        if (body && selection) {
            const range = document.createRange();
            range.selectNodeContents(body);
            selection.removeAllRanges();
            selection.addRange(range);
        }
        this.setStatus("Press Ctrl+C to copy the selected answer.", "info");
    }

    private emailAnswer(record: AnswerRecord): void {
        const report = this.reportName();
        const body = [`Question: ${record.question}`, ...(record.period ? [`Period: ${record.period}`] : []), "",
            ...this.fullLines(record), "", `From Ask My Model on the ${report} report.`].join("\n");
        this.host.launchUrl(outlookComposeUrl(`${report}: ${record.question}`, body));
    }

    // ------------------------------------------------------------ sign-in with the viewer's own account (Service)
    // Forget this visual's sign-in (here and in the visual storage every visual reads), e.g. when it ended.
    // Only that one: someone may have signed in through another visual meanwhile, and their sign-in stays there
    // (watchShared finds it).
    private async forgetSaved(ended: string): Promise<void> {
        const conn = this.sessionConn;
        if (ended && await this.sessionStore.load(conn) === ended) this.sessionStore.clear(conn);
    }
    private dropSession(): void {
        void this.forgetSaved(this.session);
        this.session = "";
        this.sessionRestored = false;
        this.signedInName = "";
        this.hideAccount();
    }
    // Answers belong to the person who asked: when their sign-in ends (signed out here or in another visual, expired,
    // or another person's) nothing of theirs stays on the screen. After an expired sign-in the server still has their
    // chat: it is shown again when they sign in (restoreChat). A sign-out ends it there too.
    private forgetPerson(): void {
        this.closeMenu(false);
        this.pinned = new Set();
        this.savedMenu.replaceChildren();
        this.chatRestoreTried = false;
        this.modelTitle = "";   // (the next check reads the pins and the chat again, for whoever is signed in then)
        this.tooltip.hide();
        if (this.conversationStarted) this.resetChat();
    }
    private applySignIn(info: HealthBody["signIn"], sentSession: string): void {
        if (!info?.required) { this.hideAccount(); return; }
        // the answer is about the session this check sent: one restored or signed in since is checked next time
        if (sentSession !== this.session) { this.healthAgain = true; return; }
        // a question is running: its own reply says the same, and keeps the question on the screen
        if (this.busy && info.status !== "ok" && this.session) { this.refreshAfterAnswer = true; return; }
        // A restored sign-in for another account than the viewer's (the optional "Viewer name" field shows
        // who is viewing): a shared computer. Not used; that viewer signs in themselves.
        const viewer = this.viewerAccount.trim().toLowerCase(), signed = typeof info.user === "string" ? info.user.trim().toLowerCase() : "";
        if (info.status === "ok" && this.sessionRestored && viewer.includes("@") && signed.includes("@") && viewer !== signed) {
            void this.forgetSaved(this.session);
            this.session = "";
            this.sessionRestored = false;
            this.signedInName = "";
            this.hideAccount();
            this.forgetPerson();
            this.showSignIn("Sign in with your own account.");
            return;
        }
        if (info.status === "ok") {
            this.sessionRestored = false;
            this.signedInName = typeof info.name === "string" ? info.name : "";
            this.showAccount();
            if (this.signInCard && !this.signInTimer) { this.signInCard.closest(".am-signin-row")?.remove(); this.signInCard = null; }
        } else if (!this.signInTimer) {
            // Not signed in, or the server forgot the sign-in (it was restarted, or it expired): ask to sign in.
            const ended = !!this.session;
            if (ended) void this.forgetSaved(this.session);
            this.session = "";
            this.sessionRestored = false;
            this.signedInName = "";
            this.hideAccount();
            if (ended) this.forgetPerson();
            this.showSignIn();
        }
    }

    private static initials(name: string): string {
        const words = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
        const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] || "?").slice(0, 2);
        return letters.toUpperCase();
    }

    // The avatar (initials) in the header; its menu has the name and Sign out.
    private showAccount(): void {
        const name = this.signedInName || "you";
        const label = `Signed in as ${name}`;
        this.accountButton.replaceChildren(el("span", "am-initials", Visual.initials(this.signedInName || "?")), el("span", "am-sr", label));
        this.accountButton.title = `${label}. Account menu`;
        this.accountButton.setAttribute("aria-label", `Account: ${label}`);
        this.accountBar.hidden = false;
        if (this.openMenu?.menu === this.accountMenu && this.accountMenu.dataset.name !== name) this.renderAccountMenu();   // (not at every check: it took the focus away)
        this.layoutHeader();
    }

    private hideAccount(): void {
        if (this.openMenu?.menu === this.accountMenu) this.closeMenu(false);
        this.accountBar.hidden = true;
        this.layoutHeader();
    }

    private renderAccountMenu(): void {
        this.accountMenu.dataset.name = this.signedInName || "you";
        const who = el("div", "am-menu-head am-account-name");
        who.append(el("div", "am-menu-sub", "Signed in as"), el("div", "am-menu-title", this.signedInName || "you"));
        const out = button("am-menu-item am-account-out");
        out.setAttribute("role", "menuitem");
        out.append(icon("logout"), el("span", "am-menu-text", "Sign out"));
        out.addEventListener("click", () => { this.closeMenu(false); void this.signOut(); });
        const sep = el("div", "am-menu-sep");
        sep.setAttribute("role", "separator");
        this.accountMenu.replaceChildren(who, sep, out);
    }

    private showSignIn(note = ""): void {
        // (a sign-in made through another visual meanwhile is picked up by itself)
        this.watchShared();
        if (this.signInCard) {
            const n = this.signInCard.querySelector(".am-signin-note");
            if (note && n && n.textContent !== note) { n.textContent = note; this.scrollToEnd(); }
            return;
        }
        const row = el("div", "am-signin-row");
        const card = el("div", "am-message am-assistant am-signin");
        card.append(el("div", "am-signin-title", "Sign in to continue"),
            el("div", "am-signin-text", "Use your work account. Answers include only the data you are permitted to see."));
        const go = button("am-signin-go", "Sign in with Microsoft");
        go.addEventListener("click", () => { void this.startSignIn(); });
        card.append(go, el("div", "am-signin-note", note));
        row.appendChild(card);
        this.messages.appendChild(row);
        this.signInCard = card;
        this.scrollToEnd();
    }

    private async startSignIn(): Promise<void> {
        const card = this.signInCard;
        if (!card || this.signInStarting || this.signInTimer !== null) return;
        this.signInStarting = true;
        (card.querySelector(".am-signin-go") as HTMLButtonElement | null)?.setAttribute("disabled", "");
        const note = card.querySelector(".am-signin-note") as HTMLElement;
        note.textContent = "Signing in…";
        try {
            const r = await this.send(`${this.serverBase}/api/auth/start`, { method: "POST", headers: this.authHeaders });
            const body = await r.json() as { session?: string; code?: string; url?: string; expiresIn?: number; answer?: string };
            if (!r.ok || !body.session || !body.code) { note.textContent = body.answer || "Sign-in couldn't be started. Try again."; card.querySelector(".am-signin-go")?.removeAttribute("disabled"); return; }
            // Only Microsoft's own sign-in pages are opened, whatever the server says.
            const url = /^https:\/\/(microsoft\.com\/devicelogin|login\.microsoftonline\.com\/[\w./-]*|aka\.ms\/devicelogin)$/i.test(String(body.url)) ? String(body.url) : "https://microsoft.com/devicelogin";
            const steps = el("ol", "am-signin-steps");
            const code = el("span", "am-signin-code", body.code);
            const open = button("am-signin-go", "Open sign-in page");
            const copy = button("am-signin-copy", "Copy code");
            open.addEventListener("click", () => this.host.launchUrl(url));
            copy.addEventListener("click", () => { void copyText(String(body.code)).then(ok => { copy.textContent = ok ? "Copied" : "Select the code and press Ctrl+C"; }); });
            const step = (...nodes: Node[]): HTMLElement => { const li = el("li", "am-signin-step"); li.append(...nodes); return li; };
            const codeRow = el("div", "am-signin-code-row");
            codeRow.append(code, copy);
            steps.append(step(el("div", "", "Open the sign-in page"), open),
                step(el("div", "", "Enter this code"), codeRow),
                step(el("div", "", "Sign in with your work account. This page updates automatically.")));
            card.querySelector(".am-signin-go")?.remove();
            card.querySelector(".am-signin-steps")?.remove();
            note.before(steps);
            note.textContent = "Waiting for sign-in…";
            this.showWhole(card.offsetHeight <= this.messages.clientHeight - 16 ? card : codeRow);
            if (!document.activeElement || document.activeElement === document.body) open.focus({ preventScroll: true });   // (the button that was pressed is gone)
            this.host.launchUrl(url);
            const pending = body.session;
            const conn = this.sessionConn;   // the server this sign-in is for
            const base = this.serverBase;
            const until = Date.now() + Math.min(900, Number(body.expiresIn) || 900) * 1000;
            const tick = async (): Promise<void> => {
                this.signInTimer = null;
                if (this.destroyed) return;
                // (signed in through another Ask My Model box meanwhile: this one follows)
                const shared = this.session ? "" : await this.sessionStore.load(conn);
                if (shared && conn === this.sessionConn && !this.session && !this.destroyed) {
                    this.session = shared;
                    this.sessionRestored = true;
                    this.signInCard?.closest(".am-signin-row")?.remove();
                    this.signInCard = null;
                    void this.checkHealth();
                    return;
                }
                if (Date.now() > until) { this.resetSignIn("The code has expired. Sign in again."); return; }
                if (conn !== this.sessionConn) return;   // (the server address changed: this sign-in is not for it)
                try {
                    const s = await fetch(`${base}/api/auth/status`, { headers: { "X-AskMyModel-Session": pending } });
                    const st = await s.json() as { status?: string; name?: string; reason?: string };
                    if (conn !== this.sessionConn) return;   // (another server meanwhile: not this one's)
                    if (this.destroyed) { if (st.status === "ok") this.sessionStore.save(conn, pending); return; }   // (the visual made in its place finds it)
                    if (st.status === "ok") {
                        this.session = pending;
                        this.sessionRestored = false;
                        // (kept for every Ask My Model visual here: they find it under this server)
                        this.sessionStore.save(conn, pending);
                        this.signedInName = st.name || "";
                        this.signInCard?.closest(".am-signin-row")?.remove();
                        this.signInCard = null;
                        this.showAccount();
                        this.status.dataset.conn = "0";
                        this.setStatus(`Signed in as ${this.signedInName}. You can now ask a question.`, "done");
                        this.modelTitle = "";
                        void this.checkHealth();
                        this.input.focus();
                        return;
                    }
                    if (st.status === "failed" || st.status === "signed_out") { this.resetSignIn(st.reason || "Sign-in was not completed. Try again."); return; }
                } catch { /* try again */ }
                if (!this.destroyed) this.signInTimer = window.setTimeout(() => { void tick(); }, 3000);
            };
            this.signInTimer = window.setTimeout(() => { void tick(); }, 3000);
        } catch {
            note.textContent = "The Ask My Model server is not reachable. Try again.";
            card.querySelector(".am-signin-go")?.removeAttribute("disabled");
        } finally {
            this.signInStarting = false;
        }
    }

    private resetSignIn(note: string): void {
        if (this.signInTimer !== null) window.clearTimeout(this.signInTimer);
        this.signInTimer = null;
        this.signInCard?.closest(".am-signin-row")?.remove();
        this.signInCard = null;
        this.showSignIn(note);
    }

    private async signOut(): Promise<void> {
        // forgotten here first (even if the viewer leaves the page before the server answers), then on the server
        // (the server ends the sign-in for every visual: the others find out at their next check or question)
        const headers = this.authHeaders;
        const url = `${this.serverBase}/api/auth/signout`;
        this.dropSession();
        this.forgetPerson();
        this.input.value = "";
        this.fitInput();
        this.periodTouched = false;
        this.period = this.presetPeriod(String(this.settings.periods.defaultPeriod.value?.value || "all") as PeriodKey);
        this.renderPeriodBar();
        this.setConnection("limited", "Authentication required: sign in with your Microsoft account.", true);
        this.showSignIn("You have signed out.");
        (this.signInCard?.querySelector(".am-signin-go") as HTMLElement | null)?.focus({ preventScroll: true });
        try { await this.send(url, { method: "POST", headers }); } catch { /* signed out here anyway */ }
    }

    // ------------------------------------------------------------ working on it
    // "Analyzing your data…" with a moving bar and the seconds so far; then what the bridge is actually doing,
    // read from it every 1.5 s ("Asking the AI to plan it · usually about 20 s", "Querying the report"), so a
    // wait reads as progress. An older bridge has no progress: the text stays, the bar keeps moving.
    private showTyping(progressId = ""): void {
        this.hideTyping();
        const card = el("div", "am-message am-assistant am-typing");
        const text = el("div", "am-typing-body");
        const line = el("div", "am-typing-line");
        const elapsed = el("span", "am-elapsed", "0 s");
        elapsed.setAttribute("aria-hidden", "true");   // (a screen reader would read every second out)
        const label = el("span", "am-typing-text", this.settings.wording.working.value?.trim() || "Analyzing your data…");
        line.append(label, elapsed);
        const bar = el("div", "am-progress");
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-label", "Progress");
        const fill = el("div", "am-progress-fill");
        bar.appendChild(fill);
        const later = el("div", "am-typing-note", "");
        later.hidden = true;
        text.append(line, bar, later);
        card.append(text);
        this.typing = card;
        this.announce(label.textContent || "");
        this.messages.appendChild(card);
        this.scrollToEnd();
        const started = Date.now();
        let usual = 0, stage = "", stageAt = started;
        this.typingTimer = window.setInterval(() => {
            const s = Math.floor((Date.now() - started) / 1000);
            elapsed.textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
            // the AI's usual time passed: say it is still going, once
            if (stage === "ai" && usual && (Date.now() - stageAt) / 1000 > usual * 1.5 && later.hidden) { later.textContent = "This is taking longer than usual."; later.hidden = false; }
            else if (!stage && s >= 20 && later.hidden) { later.textContent = "Complex questions can take up to a minute."; later.hidden = false; this.scrollToEnd(); }
        }, 1000);
        if (!progressId) return;
        const poll = async (): Promise<void> => {
            this.progressTimer = null;
            if (!this.typing || this.typing !== card) return;
            try {
                const r = await this.send(`${this.serverBase}/api/progress?id=${encodeURIComponent(progressId)}`, { headers: this.authHeaders });
                if (r.ok) {
                    const p = await r.json() as Progress;
                    if (p && typeof p.label === "string" && p.stage && p.stage !== "unknown") {
                        if (p.stage !== stage) { stage = p.stage; stageAt = Date.now(); later.hidden = true; }
                        usual = Number(p.usualSeconds) || 0;
                        const now = `${p.label}${usual ? ` · usually about ${usual} s` : ""}…`;
                        if (label.textContent !== now) { label.textContent = now; this.announce(now); }
                        const step = Number(p.step), steps = Number(p.steps) || 1;
                        if (Number.isFinite(step)) { card.classList.add("am-progress-known"); fill.style.width = `${Math.min(96, Math.max(8, Math.round(((step + 0.5) / steps) * 100)))}%`; }
                    }
                }
            } catch { /* keep the last known stage */ }
            if (this.typing === card) this.progressTimer = window.setTimeout(() => { void poll(); }, 1500);
        };
        this.progressTimer = window.setTimeout(() => { void poll(); }, 700);
    }

    private hideTyping(): void {
        if (this.typingTimer !== null) window.clearInterval(this.typingTimer);
        if (this.progressTimer !== null) window.clearTimeout(this.progressTimer);
        this.typingTimer = null;
        this.progressTimer = null;
        this.typing?.remove();
        this.typing = null;
    }

    // At the top of the answer: how the question was read, as small parts ("Sales value", "by area", "Aug 2026").
    // A part with choices opens them under the row; a choice asks again with that change (a ready-made plan).
    private addUnderstood(bubble: HTMLElement, parts: UnderstoodPart[]): void {
        if (!parts.length || !this.settings.answers.showUnderstood.value) return;
        const box = el("div", "am-understood");
        const row = el("div", "am-understood-row");
        row.appendChild(el("span", "am-understood-label", this.settings.wording.understoodLabel.value?.trim() || "Understood as"));
        const choices = el("div", "am-understood-options");
        choices.setAttribute("role", "group");
        choices.hidden = true;
        let open: HTMLButtonElement | null = null;
        for (const part of parts) {
            const chip = button(`am-u-chip am-u-${part.kind.replace(/[^a-z]/g, "")}`);
            chip.append(el("span", "am-u-text", part.text));
            chip.title = part.options.length ? `Change: ${part.text}` : part.text;
            if (part.options.length) {
                chip.append(icon("chevron"));
                chip.setAttribute("aria-expanded", "false");
                chip.addEventListener("click", () => {
                    const same = open === chip;
                    if (open) { open.setAttribute("aria-expanded", "false"); open.classList.remove("am-open"); }
                    open = same ? null : chip;
                    choices.hidden = same;
                    if (same) return;
                    chip.setAttribute("aria-expanded", "true");
                    chip.classList.add("am-open");
                    choices.setAttribute("aria-label", `Instead of ${part.text}`);
                    choices.replaceChildren(el("span", "am-u-instead", "Instead:"), ...part.options.map(o => {
                        const b = button("am-chip am-u-option", o.label);
                        b.title = o.question;
                        b.addEventListener("click", () => {
                            if (this.busy) return;
                            this.input.value = o.question;
                            void this.sendQuestion(o.plan);
                        });
                        return b;
                    }));
                });
            } else chip.classList.add("am-u-fixed");
            row.appendChild(chip);
        }
        box.append(row, choices);
        const head = bubble.querySelector(".am-card-head");
        if (head) head.after(box); else bubble.prepend(box);
    }

    // "What changed": the headline always shows; each part under it (key figures, top risers, top fallers,
    // worth a look) opens and closes, with how many lines it holds, and one button opens or closes them all.
    // Which parts start open: Format > Answers > "What changed" summary.
    private makeSections(bubble: HTMLElement): void {
        bubble.classList.add("am-summary");
        const body = bubble.querySelector(".am-answer");
        if (!body) return;
        const start = String(this.settings.answers.summaryStart.value?.value || "key");
        const parts: Array<{ head: HTMLButtonElement; panel: HTMLElement }> = [];
        let panel: HTMLElement | null = null;
        for (const node of Array.from(body.children) as HTMLElement[]) {
            if (node.classList.contains("am-subhead")) {
                const title = (node.textContent || "").trim();
                const section = el("div", "am-section");
                const head = button("am-section-head");
                panel = el("div", "am-section-body");
                panel.id = `am-section-${++Visual.detailsCount}`;
                head.setAttribute("aria-controls", panel.id);
                head.append(icon("chevron"), el("span", "am-section-title", title), el("span", "am-section-count"));
                section.append(head, panel);
                node.replaceWith(section);
                parts.push({ head, panel });
                const open = start === "all" || (start === "key" && /^(key figures|worth a look)/i.test(title));
                section.dataset.open = String(open);
                continue;
            }
            if (panel && !node.classList.contains("am-space")) panel.appendChild(node);
            else if (panel) node.remove();
        }
        if (!parts.length) return;
        const all = button("am-btn am-btn-quiet am-sections-all");
        const set = (p: { head: HTMLButtonElement; panel: HTMLElement }, open: boolean): void => {
            p.panel.hidden = !open;
            p.head.setAttribute("aria-expanded", String(open));
            p.head.classList.toggle("am-open", open);
            const n = p.panel.querySelectorAll(".am-row, .am-line").length;
            (p.head.querySelector(".am-section-count") as HTMLElement).textContent = open || !n ? "" : String(n);
        };
        const sync = (): void => { all.textContent = parts.some(p => p.panel.hidden) ? "Expand all" : "Collapse all"; };
        for (const p of parts) {
            set(p, (p.head.parentElement as HTMLElement).dataset.open === "true");
            p.head.addEventListener("click", () => { set(p, p.panel.hidden); sync(); });
        }
        all.addEventListener("click", () => { const open = parts.some(p => p.panel.hidden); for (const p of parts) set(p, open); sync(); });
        sync();
        const bar = el("div", "am-sections-bar");
        bar.appendChild(all);
        (parts[0].head.parentElement as HTMLElement).before(bar);
    }

    // Under the answer: one line with what it covers (the period) and how many notes go with it; the notes
    // open from it. The answer itself comes first, the method and caveats are one tap away, never hidden.
    private addScope(bubble: HTMLElement, parts: AnswerParts): void {
        if (!parts.scope && !parts.notes.length) return;
        const box = el("div", "am-scope");
        const head = button("am-scope-line");
        const id = `am-scope-${++Visual.detailsCount}`;
        head.append(icon("info"), el("span", "am-scope-text", parts.scope || "About this answer"));
        if (parts.notes.length) head.append(el("span", "am-scope-count", `${parts.notes.length} note${parts.notes.length > 1 ? "s" : ""}`), icon("chevron"));
        const list = el("div", "am-scope-notes");
        list.id = id;
        for (const n of parts.notes) list.appendChild(el("div", "am-line am-note", n));
        const set = (on: boolean): void => { list.hidden = !on; head.setAttribute("aria-expanded", String(on)); head.classList.toggle("am-open", on); };
        if (parts.notes.length) {
            head.setAttribute("aria-controls", id);
            head.addEventListener("click", () => { set(list.hidden); if (!list.hidden) list.scrollIntoView({ block: "nearest" }); });
        } else head.disabled = true;
        set(false);
        box.append(head, list);
        const explain = bubble.querySelector(".am-explain-box");
        if (explain) explain.before(box); else bubble.appendChild(box);
    }

    // One answer card from a reply of the bridge (a new answer, or one shown again after the visual was made
    // again). Returns the card.
    private renderReply(question: string, result: BridgeResult, plan?: Record<string, unknown>, sentPeriodLabel = ""): HTMLElement {
        const answer = typeof result?.answer === "string" ? result.answer : "";
        if (result?.mode === "error") {
            const bubble = this.addAnswer(answer.trim() || "An error occurred.", "error");
            this.addFollowUps(bubble, readFollowUps(result), typeof result?.suggestionsTitle === "string" ? result.suggestionsTitle : "");
            return bubble;
        }
        // the answer first; its period line and notes fold into one line under it (bridge 22 Oct 2026+)
        const parts = readParts(result?.parts);
        // which lines are about a figure whose rise is bad (bridge polarity.js), for renderLine
        this.lowerBetter = new Set(strings(result?.lowerIsBetter).map(s => s.toLowerCase()));
        this.higherBetter = new Set(strings(result?.higherIsBetter).map(s => s.toLowerCase()));
        let bubble: HTMLElement;
        const followUps = this.settings.answers.showFollowUps.value || result?.mode === "clarify" || result?.mode === "general" ? readFollowUps(result) : [];
        // (the pages of a long list are lines of this answer, too: with its own good and bad colors)
        try {
            bubble = this.addAnswer(parts ? parts.body : answer.trim());
            if (result?.better === "lower") bubble.classList.add("am-lower-better");
            this.addPager(bubble, strings(result?.more), followUps.length > 0);
        } finally { this.lowerBetter = new Set(); this.higherBetter = new Set(); }
        this.addChart(bubble, readChart(result?.chart), result?.view === "list", this.settings.answers.allowDrill.value ? readDrill(result?.drill) : null);
        if (result?.mode === "summary") this.makeSections(bubble);
        this.addExplain(bubble, strings(result?.details), result?.expand === true);
        if (parts) this.addScope(bubble, parts);
        const periodText = typeof result?.periodUsed === "string" && result.periodUsed ? result.periodUsed : "";
        const requestId = typeof result?.requestId === "string" && /^[0-9a-f]{6}$/.test(result.requestId) ? result.requestId : "";
        const answered = result?.live === true && (result?.mode === "dynamic-dax" || result?.mode === "summary");
        this.addCardHead(bubble, { question, answer: answer.trim(), more: strings(result?.more), period: periodText, requestId: requestId || undefined, plan, canPin: answered },
            periodText || (sentPeriodLabel && result?.mode !== "clarify" && result?.mode !== "general" ? sentPeriodLabel : ""));
        this.addUnderstood(bubble, readUnderstood(result?.understood));
        this.addFollowUps(bubble, followUps, typeof result?.suggestionsTitle === "string" ? result.suggestionsTitle : "");
        this.addMeta(bubble, result?.timings?.totalMs);
        return bubble;
    }

    // Power BI makes the visual again when the viewer comes back from another page: the chat they were having
    // is shown again from the bridge (kept in its memory per person and report, conversations.js), and its
    // conversation goes on (follow-ups such as "as a donut" still refer to its last answer).
    private chatRestoreTried = false;
    private onlyUnsent = false;   // all that is on the screen is a question that waits for the sign-in
    private chatRestoring = false;
    private async restoreChat(): Promise<void> {
        if (this.chatRestoreTried || this.chatRestoring || (this.conversationStarted && !this.onlyUnsent) || this.busy || !this.modelTitle) return;
        this.chatRestoring = true;
        let body: { available?: unknown; conversation?: unknown; turns?: unknown } | null = null;
        const report = this.savedReportKey, chat = this.conversation;
        let asked = this.session;
        try {
            await this.sessionReady;
            asked = this.session;
            const r = await this.send(`${this.serverBase}/api/conversation?report=${encodeURIComponent(this.savedReportKey)}`, { headers: this.authHeaders });
            if (r.ok) body = await r.json() as typeof body;
        } catch { body = null; } finally { this.chatRestoring = false; }
        // (not signed in yet, or the server didn't answer: tried again at the next check)
        // (someone else signed in, or nobody any more, or another report link: it isn't theirs)
        if (asked !== this.session || report !== this.savedReportKey) { window.setTimeout(() => { void this.checkHealth(); }, 0); return; }
        if (chat !== this.conversation) { this.chatRestoreTried = true; return; }   // (New chat was pressed meanwhile)
        if (body?.available !== true || (SERVICE_MODE && !asked)) return;
        this.chatRestoreTried = true;
        const turns = Array.isArray(body?.turns) ? body.turns as Array<{ question?: unknown; reply?: unknown }> : [];
        const id = typeof body?.conversation === "string" && /^[\w-]{16,64}$/.test(body.conversation) ? body.conversation : "";
        // (nothing kept, or the viewer started asking meanwhile: the new chat stays)
        if (!id || !turns.length || (this.conversationStarted && !this.onlyUnsent) || this.busy || this.destroyed) return;
        this.conversation = id;
        this.conversationStarted = true;
        // (a question that waited for the sign-in stays under the chat it belongs to)
        const waiting = this.onlyUnsent ? Array.from(this.messages.children).filter(x => x !== this.welcomeBubble?.parentElement && x !== this.chips) : [];
        waiting.forEach(x => x.remove());
        this.onlyUnsent = false;
        for (const t of turns.slice(-30)) {
            if (typeof t?.question !== "string" || !t.reply || typeof t.reply !== "object") continue;
            this.addUserMessage(t.question);
            this.renderReply(t.question, t.reply as BridgeResult);
            this.lastAsked = { question: t.question };
        }
        this.messages.append(...waiting);
        this.placeChips();
        this.layoutHeader();
        window.requestAnimationFrame(() => this.scrollToEnd());
    }

    private clearChat(): void {
        // the chat kept for this report on the bridge goes too (otherwise it would come back after a page change)
        if (this.conversationStarted && this.modelTitle) {
            void this.send(`${this.serverBase}/api/conversation/clear`, { method: "POST", headers: { "Content-Type": "application/json", ...this.authHeaders },
                body: JSON.stringify({ report: this.savedReportKey, conversation: this.conversation }) }).catch(() => undefined);
        }
        this.resetChat();
        this.input.focus();
    }
    private resetChat(): void {
        this.clearRequested = true;
        this.onlyUnsent = false;
        this.tooltip.hide();
        this.lastQuestion = "";
        this.retryButton.hidden = true;
        this.closeMenu(false);
        this.activeRequestController?.abort();
        this.hideTyping();
        this.messages.replaceChildren();
        this.lastAsked = null;
        this.conversation = Visual.newConversation();
        this.welcomeBubble = null;
        this.conversationStarted = false;
        this.showWelcome();
        // A sign-in box (or one waiting for the code) stays after a new chat.
        if (this.signInCard) this.messages.appendChild(this.signInCard.parentElement || this.signInCard);
        this.setStatus("", "ready");
        this.layoutHeader();
    }

    private stopGeneration(): void {
        if (!this.activeRequestController) return;
        this.stopRequested = true;
        this.activeRequestController.abort();
    }

    // While a question runs the send button turns into Stop (when Format > Header > Stop button is on).
    private setBusy(on: boolean): void {
        this.busy = on;
        this.root.classList.toggle("am-busy", on);
        const stop = on && this.settings.header.showStop.value;
        this.stopButton.hidden = !stop;
        this.sendButton.hidden = stop;
        this.sendButton.disabled = on;
        this.setChipsEnabled(!on);
        this.renderPeriodBar();
    }

    private async sendQuestion(plan?: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<void> {
        const question = this.input.value.trim();
        if (this.busy) return;
        if (!question) { this.setStatus("Enter a question.", "info"); this.input.focus(); return; }

        this.closeMenu(false);
        this.addUserMessage(question);
        const sentPeriod = this.period && this.periodActive ? this.period : null;
        const fresh = !this.conversationStarted || this.onlyUnsent;
        this.onlyUnsent = false;
        this.conversationStarted = true;
        this.placeChips();
        this.input.value = "";
        this.fitInput();
        this.stopRequested = false;
        this.clearRequested = false;
        this.retryButton.hidden = true;
        this.layoutHeader();
        this.setBusy(true);
        this.setStatus("", "busy");
        const progressId = Visual.newConversation();
        this.showTyping(progressId);

        const controller = new AbortController();
        this.activeRequestController = controller;
        const requestTimeout = window.setTimeout(() => controller.abort(), 120000);
        try {
            await this.sessionReady;   // (a sign-in saved before the visual was recreated goes with the question)
            // (Service) no server address built in, or no valid Report link of its own, or not signed in yet:
            // say what to do, send nothing
            const problem = this.connectionProblem;
            if (problem) throw new BridgeAnswerError(problem);
            // (1.25) the Format address has not answered as an Ask My Model server yet: nothing is sent; look again
            // (asked in the first moment: the check that runs is waited for, a few seconds)
            for (let i = 0; ADDRESS_IN_FORMAT && !this.serverBase && this.connection !== "offline" && i < 40 && !controller.signal.aborted; i++) await new Promise<void>(r => { window.setTimeout(r, 200); });
            if (ADDRESS_IN_FORMAT && !this.serverBase) {
                window.setTimeout(() => { void this.checkHealth(); }, 0);
                throw new BridgeAnswerError(this.connection === "offline" && this.connectionNote ? this.connectionNote : "Connecting to the server. Try again in a moment.");
            }
            if (SERVICE_MODE && !this.session) { this.onlyUnsent = fresh; this.showSignIn(); throw new BridgeAnswerError("Sign in with your Microsoft account, then try again."); }
            const sentSession = this.session;
            const response = await this.send(this.bridgeUrl, {
                signal: controller.signal,
                method: "POST",
                headers: { "Content-Type": "application/json", ...this.authHeaders },
                body: JSON.stringify({
                    question,
                    chartTypes: this.chartTypes(),
                    maxButtons: 12,   // (a list of processes is given as buttons; an older visual gets it in the text too)
                    conversation: this.conversation,
                    // (Desktop: the fields say which open report; Service: only this visual's own Report link)
                    ...(!SERVICE_MODE && this.boundFields.length ? { fields: this.boundFields } : {}),
                    ...(SERVICE_MODE ? { reportLink: this.reportLink } : {}),
                    ...(this.pageValue ? { pageValue: this.pageValue } : {}),
                    ...(plan ? { plan } : {}),
                    ...extra,
                    progress: progressId,
                    ...(sentPeriod ? { period: { from: sentPeriod.from, to: sentPeriod.to, label: sentPeriod.key === "custom" ? "Custom period" : sentPeriod.label } } : {})
                })
            });
            this.lastAsked = { question, ...(plan ? { plan } : {}) };   // (also when it fails: another period asks this one again, not the one before)
            let result: BridgeResult | null = null;
            try {
                const body: unknown = await response.json();
                if (body && typeof body === "object") result = body as BridgeResult;
            } catch { /* not JSON: handled below */ }

            if (SERVICE_MODE && !response.ok && sentSession === this.session && result?.kind === "sign_in") {
                // the sign-in ended (signed out, expired, revoked, or the server restarted)
                this.dropSession();
                this.forgetPerson();
                // (the question itself stays, to ask again after signing in)
                this.clearRequested = false;
                this.conversationStarted = true;
                this.onlyUnsent = true;
                this.placeChips();
                this.addUserMessage(question);
                this.setConnection("limited", "Authentication required: sign in with your Microsoft account.", true);
                this.showSignIn();
            }
            if (!response.ok) {
                const text = typeof result?.answer === "string" && result.answer.trim() ? result.answer.trim()
                    : typeof result?.error === "string" ? result.error : "An error occurred. Try again.";
                throw new BridgeAnswerError(text, readFollowUps(result), typeof result?.suggestionsTitle === "string" ? result.suggestionsTitle : "");
            }
            const answer = result?.answer;
            if (typeof answer !== "string" || !answer.trim()) throw new BridgeAnswerError("No answer was received. Try again.");

            this.hideTyping();
            const bubble = this.renderReply(question, result as BridgeResult, plan, sentPeriod ? sentPeriod.label : "");
            this.reveal(bubble);
            this.lastAsked = { question, ...(plan ? { plan } : {}) };
            this.refreshAfterAnswer = true; // the report's model may have just been read: refresh periods + suggestions
            this.lastQuestion = "";
            if (result?.mode === "clarify") this.setStatus("Select an option, or enter your own question.", "info");
            else this.setStatus("", "done");
            if (this.connection !== "live") void this.checkHealth();
        } catch (error) {
            this.hideTyping();
            const wasAborted = error instanceof DOMException && error.name === "AbortError";
            if (this.clearRequested) {
                // the chat was cleared while a question was running: keep it clean
            } else if (wasAborted && this.stopRequested) {
                this.addAnswer("Stopped.").classList.add("am-stopped");
                this.setStatus("", "ready");
            } else {
                this.lastQuestion = question;
                this.lastPlan = plan;
                this.retryButton.hidden = !this.settings.header.showRetry.value;
                if (wasAborted) {
                    this.addAnswer("The request timed out after 2 minutes. Try again, or use a shorter period.", "error");
                    this.setStatus("", "error");
                } else if (error instanceof BridgeAnswerError) {
                    const bubble = this.addAnswer(error.message, "error");
                    this.addFollowUps(bubble, error.followUps, error.followUpsTitle);
                    this.reveal(bubble);
                    this.setStatus("", "error");
                } else {
                    this.addAnswer(SERVICE_MODE
                        ? "The Ask My Model server is not reachable. Check your internet connection and try again. If the problem continues, contact your Ask My Model administrator."
                        : "Ask My Model on this computer is not reachable. Try again in a moment.", "error");
                    this.setConnection("offline", this.offlineNote());
                }
            }
        } finally {
            window.clearTimeout(requestTimeout);
            if (this.activeRequestController === controller) this.activeRequestController = null;
            this.setBusy(false);
            this.layoutHeader();
            if (this.refreshAfterAnswer) { this.refreshAfterAnswer = false; void this.checkHealth(); }
            if (!this.openMenu) this.input.focus();
        }
    }
}
