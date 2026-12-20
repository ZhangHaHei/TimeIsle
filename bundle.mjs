import { readFileSync, writeFileSync } from "node:fs";
const load = (path) => readFileSync("apps/client/dist/" + path, "utf8");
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
writeFileSync("TimeIsle.html", page);
