import powerbiVisualsConfigs from "eslint-plugin-powerbi-visuals";

export default [
    powerbiVisualsConfigs.configs.recommended,
    {
        // This is an operator-run Node.js packaging CLI, not code bundled into the Power BI visual.
        // It intentionally accepts local paths through its command-line options; keep the rule enabled for visual code.
        files: ["stamp-visual.js"],
        rules: { "powerbi-visuals/non-literal-fs-path": "off" },
    },
    {
        ignores: ["node_modules/**", "dist/**", ".vscode/**", ".tmp/**"],
    },
];