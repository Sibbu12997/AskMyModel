// (the visual's libraries: borrowed from any folder with powerbi-visuals-utils-formattingmodel installed; VISUAL_MODULES says which)
const NM = (process.env.VISUAL_MODULES || "C:/Users/acer/Downloads/ComparisonBarChart/visual/node_modules") + "/", fs = require("fs"), path = require("path");
const es = require("C:/AskMyModel/Build-Tools/tools/node_modules/esbuild"), less = require("C:/Users/acer/AppData/Roaming/npm/node_modules/powerbi-visuals-tools/node_modules/less");
(async () => { fs.mkdirSync(__dirname + "/out", { recursive: true });
for (const [v, dir] of [["v124", "C:/AskMyModel/Visual/Source"], ["v125", "C:/AskMyModel/Visual/Source-Address"]]) {
  fs.writeFileSync(`${__dirname}/out/${v}.css`, (await less.render(fs.readFileSync(dir + "/style/visual.less", "utf8"), { filename: dir + "/style/visual.less" })).css);
  await es.build({ entryPoints: [dir + "/src/visual.ts"], bundle: true, outfile: `${__dirname}/out/${v}.js`, format: "iife", globalName: v, target: "es2022", tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: true } }, nodePaths: [NM], plugins: [{ name: "x", setup(b) {
    b.onResolve({ filter: /\.less$/ }, () => ({ path: "e", namespace: "e" })); b.onResolve({ filter: /^powerbi-visuals-api$/ }, () => ({ path: "api", namespace: "e" }));
    b.onLoad({ filter: /.*/, namespace: "e" }, () => ({ contents: "const p={visuals:{ValidatorType:{Min:0,Max:1},VisualDataRoleKind:{}}};export default p;export const visuals=p.visuals;", loader: "js" }));
    b.onLoad({ filter: /mode\.ts$/ }, a => ({ contents: fs.readFileSync(a.path, "utf8").replace("__ASKMYMODEL_PUBLIC_URL__", "https://ai.example.test"), loader: "ts" })); } }] });
}
console.log("built"); })().catch(e => { console.log(String(e).slice(0, 1500)); process.exit(1); });
