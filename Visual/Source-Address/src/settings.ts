// GENERATED from visual-shared/src/settings.ts by visual-shared/sync.js. Do not edit here: edit the shared copy, then run "node visual-shared/sync.js".
"use strict";

import powerbi from "powerbi-visuals-api";
import { formattingSettings } from "powerbi-visuals-utils-formattingmodel";
import { SERVICE_MODE } from "./mode";

import Card = formattingSettings.SimpleCard;
import CompositeCard = formattingSettings.CompositeCard;
import Group = formattingSettings.Group;
import Model = formattingSettings.Model;

// The Format pane, laid out like Power BI's own visuals: one card per part of the visual, an on/off switch
// on the parts that can be hidden, fonts as one font control, and plain names for everything.

// {name} = the viewer's first name (from the "User name" field), {assistant} = the title.
export const DEFAULT_WELCOME = "Welcome, {name}. Ask a question about this report.";
export const DEFAULT_FOOTER = "Answers are based on this report's live data";
export const DEFAULT_PLACEHOLDER = "Ask a question about this report…";
export const DEFAULT_SAMPLES = [
    "Total sales",
    "Top 10 items by sales",
    "Sales by route",
    "Monthly sales trend",
    "Which items have zero sales?",
    "Which routes declined most this month vs last month?"
].join(" | ");
// Earlier default texts: still treated as "not changed", so reports that kept them get the new ones.
export const OLD_DEFAULTS = {
    welcome: ["Welcome, {name}. How can {assistant} help you?", "Hi {name} 👋 Ready to explore your data?"],
    samples: [
        "Total sales | Top 10 items by sales | Sales by route | Monthly sales trend | Which salesmen have the highest sales? | Wastage by area | Which items have zero sales? | Which routes declined most this month vs last month?",
        "Total sales | Top 10 items by sales | Sales by route | Monthly sales trend | Which salesmen have the highest sales? | Wastage by area | Which items have zero sales? | Which routes declined most from 2023 to 2024?"
    ]
};

const color = (value: string): powerbi.ThemeColorData => ({ value });
const toggle = (name: string, displayName: string, value: boolean): formattingSettings.ToggleSwitch =>
    new formattingSettings.ToggleSwitch({ name, displayName, value });
const colorPicker = (name: string, displayName: string, value: string): formattingSettings.ColorPicker =>
    new formattingSettings.ColorPicker({ name, displayName, value: color(value) });
const number = (name: string, displayName: string, value: number, min: number, max: number): formattingSettings.NumUpDown =>
    new formattingSettings.NumUpDown({ name, displayName, value, options: { minValue: { type: powerbi.visuals.ValidatorType.Min, value: min }, maxValue: { type: powerbi.visuals.ValidatorType.Max, value: max } } });
const slider = (name: string, displayName: string, value: number, min: number, max: number): formattingSettings.Slider =>
    new formattingSettings.Slider({ name, displayName, value, options: { minValue: { type: powerbi.visuals.ValidatorType.Min, value: min }, maxValue: { type: powerbi.visuals.ValidatorType.Max, value: max } } });
const text = (name: string, displayName: string, value: string, placeholder = ""): formattingSettings.TextInput =>
    new formattingSettings.TextInput({ name, displayName, value, placeholder: placeholder || value });
const font = (prefix: string, family: string, size: number, bold: boolean, withItalic = true): formattingSettings.FontControl =>
    new formattingSettings.FontControl({
        name: `${prefix}Font`, displayName: "Font",
        fontFamily: new formattingSettings.FontPicker({ name: `${prefix}FontFamily`, value: family }),
        fontSize: number(`${prefix}FontSize`, "Text size", size, 8, 40),
        bold: toggle(`${prefix}Bold`, "Bold", bold),
        ...(withItalic ? { italic: toggle(`${prefix}Italic`, "Italic", false) } : {})
    });

export const PERIOD_CHOICES: powerbi.IEnumMember[] = [
    { value: "all", displayName: "All data" },
    { value: "month", displayName: "Latest month" },
    { value: "quarter", displayName: "Latest quarter" },
    { value: "year", displayName: "Latest year" }
];
const ALIGN: powerbi.IEnumMember[] = [{ value: "left", displayName: "Left" }, { value: "center", displayName: "Center" }, { value: "right", displayName: "Right" }];
// Which parts of a "What changed" summary start open (each opens and closes with a tap).
export const SUMMARY_START: powerbi.IEnumMember[] = [
    { value: "key", displayName: "Key figures and Worth a look" },
    { value: "all", displayName: "All parts" },
    { value: "none", displayName: "None (headline only)" }
];
const SEND_STYLES: powerbi.IEnumMember[] = [{ value: "icon", displayName: "Icon" }, { value: "text", displayName: "Text" }, { value: "both", displayName: "Icon and text" }];

// ---- Report link (Service build only: SERVICE_MODE in mode.ts): which report this visual answers from.
// The Desktop build keeps the card in the model but not in the Format pane (its capabilities have no "connection").
// 1.24: the server address is built into the visual and there is no access key: this is the only connection setting.
const REPORT_LINK_HINT = "Required: this report's address from app.powerbi.com (https://app.powerbi.com/groups/…/reports/…). Each Ask My Model visual needs it; answers come only from this report's semantic model";
// 1.25: the Ask My Model server's https address, typed by the report's author (no stamping). Only report editors
// can change it; viewers see the visual's status, which names the address when it can't be reached.
const SERVER_HINT = "Required: your Ask My Model server's https address, as your administrator gave it (for example https://ai.yourcompany.com). Only https, with no path";
class ConnectionCard extends Card {
    serverAddress = new formattingSettings.TextInput({
        name: "serverAddress", displayName: "Server address", value: "",
        placeholder: "https://ai.yourcompany.com",
        description: SERVER_HINT
    });
    reportLink = new formattingSettings.TextInput({
        name: "reportLink", displayName: "Report link", value: "",
        placeholder: "https://app.powerbi.com/groups/…/reports/…",
        description: REPORT_LINK_HINT
    });
    name = "connection";
    displayName = "Connection";
    slices = [this.serverAddress, this.reportLink];
}

// ---- Style: the whole visual
class StyleCard extends CompositeCard {
    font = new formattingSettings.FontPicker({ name: "fontFamily", displayName: "Font", value: "Segoe UI" });
    accent = colorPicker("accent", "Highlight color", "#14B8A6");
    accentText = colorPicker("accentText", "Text on highlight", "#111827");
    background = colorPicker("background", "Background", "#F8FAFC");
    border = toggle("border", "Border", true);
    borderColor = colorPicker("borderColor", "Border color", "#E2E8F0");
    radius = slider("radius", "Rounded corners", 14, 0, 30);
    shadow = toggle("shadow", "Shadow", true);
    padding = slider("padding", "Padding", 14, 4, 32);
    spacing = slider("spacing", "Space between messages", 12, 2, 32);
    name = "style";
    displayName = "Style";
    groups: Group[] = [
        new Group({ name: "styleColors", displayName: "Colors and font", slices: [this.font, this.accent, this.accentText, this.background] }),
        new Group({ name: "styleFrame", displayName: "Border and shape", slices: [this.border, this.borderColor, this.radius, this.shadow] }),
        new Group({ name: "styleSpacing", displayName: "Spacing", slices: [this.padding, this.spacing] })
    ];
}

// ---- Header: title, subtitle, connection status and buttons
class HeaderCard extends CompositeCard {
    show = toggle("show", "Header", true);
    title = text("title", "Title", "Ask My Model", "Visual title");
    titleFont = font("title", "Segoe UI Semibold", 16, true);
    titleColor = colorPicker("titleColor", "Title color", "#FFFFFF");
    showSubtitle = toggle("showSubtitle", "Subtitle", true);
    subtitle = text("subtitle", "Text", "Ask questions about your report", "Subtitle");
    subtitleSize = number("subtitleSize", "Text size", 11, 8, 24);
    subtitleColor = colorPicker("subtitleColor", "Color", "#CBD5E1");
    background = colorPicker("background", "Background", "#1b1740");
    showStatus = toggle("showStatus", "Connection status", true);
    statusLabel = text("statusLabel", "Status when connected", "Live");
    showNewChat = toggle("showNewChat", "New chat button", true);
    showStop = toggle("showStop", "Stop button", true);
    showRetry = toggle("showRetry", "Try again button", true);
    showSummary = toggle("showSummary", "\"What changed\" button", true);
    showSaved = toggle("showSaved", "Pinned and recent questions", true);
    topLevelSlice = this.show;
    name = "header";
    displayName = "Header";
    groups: Group[] = [
        new Group({ name: "headerTitle", displayName: "Title", slices: [this.title, this.titleFont, this.titleColor] }),
        new Group({ name: "headerSubtitle", displayName: "Subtitle", topLevelSlice: this.showSubtitle, slices: [this.subtitle, this.subtitleSize, this.subtitleColor] }),
        new Group({ name: "headerBar", displayName: "Bar", slices: [this.background, this.showStatus, this.statusLabel, this.showSummary, this.showSaved, this.showNewChat, this.showStop, this.showRetry] })
    ];
}

// ---- Answers
class AnswersCard extends CompositeCard {
    answerFont = font("answer", "Segoe UI", 13, false, false);
    textColor = colorPicker("textColor", "Text color", "#1b1740");
    background = colorPicker("background", "Bubble color", "#FFFFFF");
    mutedColor = colorPicker("mutedColor", "Secondary text", "#5B6B82");
    upColor = colorPicker("upColor", "Increase", "#15803D");
    downColor = colorPicker("downColor", "Decrease", "#B91C1C");
    alignValues = toggle("alignValues", "Line up values in lists", true);
    showExplain = toggle("showExplain", "Explain button", true);
    explainLabel = text("explainLabel", "Button text", "Explain");
    openExplain = toggle("openExplain", "Always open", false);
    showFollowUps = toggle("showFollowUps", "Suggested next questions", true);
    showUnderstood = toggle("showUnderstood", "\"Understood as\" line", true);
    showFeedback = toggle("showFeedback", "Helpful / not helpful buttons", true);
    showPin = toggle("showPin", "Pin button", true);
    allowDrill = toggle("allowDrill", "Drill down on select", true);
    summaryStart = new formattingSettings.ItemDropdown({ name: "summaryStart", displayName: "Parts open at first", items: SUMMARY_START, value: SUMMARY_START[0] });
    showCopy = toggle("showCopy", "Copy button", true);
    showEmail = toggle("showEmail", "Email button", true);
    showEdit = toggle("showEdit", "Edit my question", true);
    showTime = toggle("showTime", "Answer time", true);
    radius = slider("radius", "Rounded corners", 14, 0, 30);
    width = slider("width", "Width (%)", 92, 55, 100);
    name = "answers";
    displayName = "Answers";
    groups: Group[] = [
        new Group({ name: "answersText", displayName: "Text", slices: [this.answerFont, this.textColor, this.background, this.mutedColor] }),
        new Group({ name: "answersLists", displayName: "Lists and changes", slices: [this.alignValues, this.upColor, this.downColor] }),
        new Group({ name: "answersExplain", displayName: "Explanation", topLevelSlice: this.showExplain, slices: [this.explainLabel, this.openExplain] }),
        new Group({ name: "answersShare", displayName: "Copy, share and pin", slices: [this.showCopy, this.showEdit, this.showEmail, this.showPin] }),
        new Group({ name: "answersSummary", displayName: "\"What changed\" summary", slices: [this.summaryStart] }),
        new Group({ name: "answersMore", displayName: "Shape and extras", slices: [this.showUnderstood, this.showFollowUps, this.allowDrill, this.showFeedback, this.showTime, this.radius, this.width] })
    ];
}

// ---- Charts under answers (the bridge picks the chart from the answer's shape)
export const PIE_CHOICES: powerbi.IEnumMember[] = [
    { value: "small", displayName: "Shares and small breakdowns" },
    { value: "shares", displayName: "Only when a share is asked" },
    { value: "never", displayName: "Never (always bars)" }
];
export const COLOR_CHOICES: powerbi.IEnumMember[] = [
    { value: "theme", displayName: "Report theme" },
    { value: "custom", displayName: "Custom" }
];
const KPI_VALUE_CHOICES: powerbi.IEnumMember[] = [
    { value: "both", displayName: "Short and exact (82.5M + 8,25,12,431)" },
    { value: "short", displayName: "Short only (82.5M)" },
    { value: "full", displayName: "Exact only (8,25,12,431)" }
];
const START_CHOICES: powerbi.IEnumMember[] = [{ value: "chart", displayName: "Chart" }, { value: "list", displayName: "List" }];
export const LEGEND_VALUE_CHOICES: powerbi.IEnumMember[] = [
    { value: "percent", displayName: "Percent" },
    { value: "value", displayName: "Value" },
    { value: "both", displayName: "Value and percent" }
];
export const LEGEND_POSITION_CHOICES: powerbi.IEnumMember[] = [{ value: "right", displayName: "Right" }, { value: "bottom", displayName: "Bottom" }];
const described = <T extends { description?: string }>(slice: T, description: string): T => { slice.description = description; return slice; };
// Limits of the numeric chart settings (the Format pane checks them too; the code clamps saved values).
export const CHART_LIMITS = {
    maxBars: [3, 15, 10], lineHeight: [110, 320, 170], kpiSize: [14, 48, 26], donutInner: [0, 80, 55],
    areaOpacity: [5, 90, 25], ribbonMax: [2, 8, 8], ganttRowHeight: [16, 44, 24]
} as const;
class ChartsCard extends CompositeCard {
    show = toggle("show", "Charts", true);
    // General
    startWith = new formattingSettings.ItemDropdown({ name: "startWith", displayName: "Show first", items: START_CHOICES, value: START_CHOICES[0] });
    maxBars = slider("maxBars", "Most bars", 10, 3, 15);
    showValues = toggle("showValues", "Values next to bars", true);
    kpiValue = new formattingSettings.ItemDropdown({ name: "kpiValue", displayName: "Number shows", items: KPI_VALUE_CHOICES, value: KPI_VALUE_CHOICES[0] });
    kpiSize = number("kpiSize", "Big number size", 26, 14, 48);
    // Colors
    colorSource = new formattingSettings.ItemDropdown({ name: "colorSource", displayName: "Colors", items: COLOR_CHOICES, value: COLOR_CHOICES[0] });
    mainColor = colorPicker("mainColor", "Bar and line color", "#4c3fd6");
    otherColor = colorPicker("otherColor", "Other / comparison color", "#A3A3A3");
    // Chart types the assistant may use (off: a simpler chart, or none, is drawn instead)
    allowArea = described(toggle("allowArea", "Area charts", true), "Running totals as a filled area. Off: a line chart instead");
    allowDonut = described(toggle("allowDonut", "Donut charts", true), "Shares of a whole as a donut. Off: bars instead");
    allowGauge = described(toggle("allowGauge", "Gauges", true), "Actual against a target. Off: a number tile with a progress bar");
    allowColumn = described(toggle("allowColumn", "Stacked columns", true), "Each month's total split by a category (e.g. monthly sales by area). Off: a ribbon instead");
    allowRibbon = described(toggle("allowRibbon", "Ribbon charts", true), "How a ranking changes over time. Off: no chart, the answer text stays");
    allowGantt = described(toggle("allowGantt", "Timelines (Gantt)", true), "Start to end dates per row. Off: no chart, the answer text stays");
    allowTree = described(toggle("allowTree", "Decomposition trees", true), "Breakdowns you can open level by level. Off: no chart, the answer text stays");
    allowWaterfall = described(toggle("allowWaterfall", "Waterfall charts", true), "From one total, through each change, to the next (e.g. sales change by area this month vs last). Increases and decreases use the colors in Answers > Lists and changes. Off: bars up and down instead");
    // Donut
    pies = new formattingSettings.ItemDropdown({ name: "pies", displayName: "Use a donut for", items: PIE_CHOICES, value: PIE_CHOICES[0] });
    donutLabels = described(toggle("donutLabels", "Percent on slices", false), "Writes the percent on slices that have room for it");
    donutLegendValues = new formattingSettings.ItemDropdown({ name: "donutLegendValues", displayName: "Legend shows", items: LEGEND_VALUE_CHOICES, value: LEGEND_VALUE_CHOICES[0] });
    donutLegend = described(new formattingSettings.ItemDropdown({ name: "donutLegend", displayName: "Legend position", items: LEGEND_POSITION_CHOICES, value: LEGEND_POSITION_CHOICES[0] }), "Narrow visuals always put the legend under the donut");
    donutInner = described(slider("donutInner", "Hole size (%)", 55, 0, 80), "0 draws a full pie");
    // Gauge
    gaugeColor = described(colorPicker("gaugeColor", "Fill color", "#4c3fd6"), "Used when Colors is Custom; otherwise the report theme's color");
    targetColor = colorPicker("targetColor", "Target marker color", "#1b1740");
    gaugeMinMax = toggle("gaugeMinMax", "Start and end values", true);
    // Trend (line and area)
    lineHeight = slider("lineHeight", "Height", 170, 110, 320);
    showPoints = described(toggle("showPoints", "Dots on every point", false), "The latest value always gets a dot");
    areaOpacity = slider("areaOpacity", "Area fill opacity (%)", 25, 5, 90);
    // Ribbon
    ribbonMax = described(slider("ribbonMax", "Most members", 8, 2, 8), "The biggest members over all periods are kept");
    // Gantt
    ganttRowHeight = slider("ganttRowHeight", "Row height", 24, 16, 44);
    ganttProgress = described(toggle("ganttProgress", "Show progress", true), "Fills each bar up to its progress, when the answer has one");
    // Decomposition tree
    treePercent = described(toggle("treePercent", "Percent of parent", true), "Shows each node's share of the node it breaks down");
    topLevelSlice = this.show;
    name = "charts";
    displayName = "Charts";
    groups: Group[] = [
        new Group({ name: "chartsGeneral", displayName: "General", slices: [this.startWith, this.maxBars, this.showValues, this.kpiValue, this.kpiSize] }),
        new Group({ name: "chartsColors", displayName: "Colors", slices: [this.colorSource, this.mainColor, this.otherColor] }),
        new Group({ name: "chartsTypes", displayName: "Chart types the assistant may use", slices: [this.allowArea, this.allowDonut, this.allowGauge, this.allowColumn, this.allowRibbon, this.allowGantt, this.allowTree, this.allowWaterfall] }),
        new Group({ name: "chartsDonut", displayName: "Donut", slices: [this.pies, this.donutLabels, this.donutLegendValues, this.donutLegend, this.donutInner] }),
        new Group({ name: "chartsGauge", displayName: "Gauge", slices: [this.gaugeColor, this.targetColor, this.gaugeMinMax] }),
        new Group({ name: "chartsTrend", displayName: "Line and area", slices: [this.lineHeight, this.showPoints, this.areaOpacity] }),
        new Group({ name: "chartsRibbon", displayName: "Ribbon", slices: [this.ribbonMax] }),
        new Group({ name: "chartsGantt", displayName: "Timeline (Gantt)", slices: [this.ganttRowHeight, this.ganttProgress] }),
        new Group({ name: "chartsTree", displayName: "Decomposition tree", slices: [this.treePercent] })
    ];
}

// ---- The viewer's own questions
class QuestionsCard extends Card {
    background = colorPicker("background", "Bubble color", "#1b1740");
    textColor = colorPicker("textColor", "Text color", "#FFFFFF");
    size = number("size", "Text size", 13, 8, 32);
    bold = toggle("bold", "Bold", false);
    radius = slider("radius", "Rounded corners", 14, 0, 30);
    name = "questions";
    displayName = "Your questions";
    slices = [this.background, this.textColor, this.size, this.bold, this.radius];
}

// ---- Suggested questions under the welcome message
class SuggestionsCard extends CompositeCard {
    show = toggle("show", "Suggested questions", true);
    list = new formattingSettings.TextArea({ name: "list", displayName: "Questions (separate with |)", value: DEFAULT_SAMPLES, placeholder: "Question 1 | Question 2" });
    size = number("size", "Text size", 12, 8, 24);
    background = colorPicker("background", "Background", "#FFFFFF");
    textColor = colorPicker("textColor", "Text color", "#1b1740");
    borderColor = colorPicker("borderColor", "Border color", "#E2E8F0");
    topLevelSlice = this.show;
    name = "suggestions";
    displayName = "Suggested questions";
    groups: Group[] = [
        new Group({ name: "suggestionsList", displayName: "Questions", slices: [this.list] }),
        new Group({ name: "suggestionsLook", displayName: "Look", slices: [this.size, this.background, this.textColor, this.borderColor] })
    ];
}

// ---- Period selector (in the header; shown once the server reports the data's date range)
class PeriodCard extends Card {
    show = toggle("show", "Period selector", true);
    defaultPeriod = new formattingSettings.ItemDropdown({ name: "defaultPeriod", displayName: "Start with", items: PERIOD_CHOICES, value: PERIOD_CHOICES[0] });
    showCustom = toggle("showCustom", "Custom range", true);
    topLevelSlice = this.show;
    name = "periods";
    displayName = "Period selector";
    slices = [this.defaultPeriod, this.showCustom];
}

// ---- Question box
class InputCard extends CompositeCard {
    placeholder = text("placeholder", "Hint text", DEFAULT_PLACEHOLDER);
    size = number("size", "Text size", 13, 8, 28);
    background = colorPicker("background", "Background", "#FFFFFF");
    textColor = colorPicker("textColor", "Text color", "#1b1740");
    borderColor = colorPicker("borderColor", "Border color", "#CBD5E1");
    radius = slider("radius", "Rounded corners", 22, 0, 30);
    sendStyle = new formattingSettings.ItemDropdown({ name: "sendStyle", displayName: "Send button shows", items: SEND_STYLES, value: SEND_STYLES[0] });
    sendLabel = text("sendLabel", "Send button text", "Send");
    name = "inputBox";
    displayName = "Question box";
    groups: Group[] = [
        new Group({ name: "inputText", displayName: "Box", slices: [this.placeholder, this.size, this.background, this.textColor, this.borderColor, this.radius] }),
        new Group({ name: "inputSend", displayName: "Send button", slices: [this.sendStyle, this.sendLabel] })
    ];
}

// ---- Footer, and the slim bar above the question box for hints, errors and connection problems
class FooterCard extends Card {
    show = toggle("show", "Footer", true);
    footerText = text("text", "Text", DEFAULT_FOOTER);
    size = number("size", "Text size", 10, 7, 20);
    textColor = colorPicker("textColor", "Color", "#5B6B82");
    align = new formattingSettings.ItemDropdown({ name: "align", displayName: "Alignment", items: ALIGN, value: ALIGN[2] });
    showStatusLine = toggle("showStatusLine", "Hints and problems bar", true);
    topLevelSlice = this.show;
    name = "footer";
    displayName = "Footer";
    slices = [this.footerText, this.size, this.textColor, this.align, this.showStatusLine];
}

// ---- Words shown to viewers
class WordingCard extends Card {
    welcome = new formattingSettings.TextArea({ name: "welcome", displayName: "Welcome message ({name} = viewer, {assistant} = title)", value: DEFAULT_WELCOME, placeholder: DEFAULT_WELCOME });
    newChat = text("newChat", "New chat button", "New chat");
    stop = text("stop", "Stop button", "Stop");
    retry = text("retry", "Try again button", "Try again");
    working = text("working", "While working", "Analyzing your data…");
    summaryLabel = text("summaryLabel", "\"What changed\" button", "What changed");
    understoodLabel = text("understoodLabel", "\"Understood as\" label", "Understood as");
    name = "wording";
    displayName = "Wording";
    slices = [this.welcome, this.newChat, this.stop, this.retry, this.working, this.summaryLabel, this.understoodLabel];
}

export class VisualFormattingSettingsModel extends Model {
    connection = new ConnectionCard();
    style = new StyleCard();
    header = new HeaderCard();
    answers = new AnswersCard();
    charts = new ChartsCard();
    questions = new QuestionsCard();
    suggestions = new SuggestionsCard();
    periods = new PeriodCard();
    inputBox = new InputCard();
    footer = new FooterCard();
    wording = new WordingCard();
    cards = [...(SERVICE_MODE ? [this.connection] : []), this.style, this.header, this.answers, this.charts, this.questions, this.suggestions, this.periods, this.inputBox, this.footer, this.wording];
}
