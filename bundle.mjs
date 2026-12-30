import { writeFileSync } from "node:fs";
import { build } from "vite";

// Hosted and native builds keep the PDF engine lazy. The file:// export must
// work without fetching any scripts or styles, including after a restart.
const { output } = await build({
  root: "apps/client",
  logLevel: "error",
  build: {
    write: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const load = (path) => {
  const asset = output.find((part) => part.fileName === path);
  if (!asset) throw Error("Missing offline asset " + path);
  return asset.type === "chunk"
    ? asset.code
    : Buffer.from(asset.source).toString("utf8");
};
let page = load("index.html");
page = page.replace(
  /<script[^>]*src="\/(.*?)"><\/script>/,
  (_, file) =>
    '<script defer type="module">' +
    load(file).replace(/<\/script/gi, "<\\/script") +
    "</script>",
);
page = page.replace(
  /<link[^>]*href="\/(.*?)">/,
  (_, file) => "<style>" + load(file) + "</style>",
);
if (
  output.some(
    (part) =>
      part.type === "chunk" &&
      (part.imports.length || part.dynamicImports.length),
  ) ||
  /<(?:script[^>]+src|link[^>]+href)="\//.test(page)
)
  throw Error("Standalone export still requires external files");
writeFileSync("TimeIsle.html", page);
