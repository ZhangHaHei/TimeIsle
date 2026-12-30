import assert from "node:assert/strict";

// Synthetic three-page document, with a vector-only final page. Map QXYZ to Chinese glyphs.
export function samplePdf() {
  const stream = (body) =>
    "<< /Length " +
    Buffer.byteLength(body) +
    " >>\nstream\n" +
    body +
    "\nendstream";
  function page(content) {
    return (
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 720] /Resources << /Font << /F1 3 0 R >> >> /Contents " +
      content +
      " 0 R >>"
    );
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 10 0 R >>",
    page(5),
    stream("BT /F1 15 Tf 40 650 Td (Release check. First page.) Tj ET"),
    page(7),
    stream(
      "BT /F1 15 Tf 40 650 Td (QXYZ impedance, IMPEDANCE <img src=x>.) Tj ET",
    ),
    page(9),
    stream("0.1 0.4 0.7 rg 0 0 480 720 re f"),
    stream(`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Synthetic def
/CMapType 2 def
1 begincodespacerange
<00> <FF>
endcodespacerange
4 beginbfrange
<00> <50> <0000>
<52> <57> <0052>
<5B> <7F> <005B>
<80> <FF> <0080>
endbfrange
4 beginbfchar
<51> <963B>
<58> <6297>
<59> <5339>
<5A> <914D>
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`),
  ];
  let pdf = "%PDF-1.7\n";
  const refs = ["0000000000 65535 f "];
  for (const [i, value] of objects.entries()) {
    refs.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += i + 1 + " 0 obj\n" + value + "\nendobj\n";
  }
  return Buffer.from(
    pdf +
      "xref\n0 " +
      refs.length +
      "\n" +
      refs.join("\n") +
      "\ntrailer\n<< /Size " +
      refs.length +
      " /Root 1 0 R >>\nstartxref\n" +
      pdf.length +
      "\n%%EOF\n",
  ).toString("base64");
}

export async function pdfSmoke(browser, url) {
  const p = await browser.newPage({ viewport: { width: 375, height: 820 } });
  p.setDefaultTimeout(8000);
  const hosted = url === "https://preview.invalid/";
  const calls = [],
    errors = [],
    engines = [];

  p.on("pageerror", (e) => errors.push(e.message));
  await p.route(/^https?:/, (route) => {
    const resource = new URL(route.request().url());
    if (
      hosted &&
      resource.origin === new URL(url).origin &&
      (resource.pathname === "/" ||
        /^\/assets\/[\w-]+\.(js|css)$/.test(resource.pathname))
    ) {
      if (resource.pathname.startsWith("/assets/pdfEngine-"))
        engines.push(resource.pathname);
      const name =
        resource.pathname === "/" ? "/index.html" : resource.pathname;
      return route.fulfill({ path: "apps/client/dist" + name });
    }
    calls.push(route.request().url());
    return route.abort();
  });
  const doc = {
    id: "pdf",
    kind: "资料库",
    title: "样书",
    note: "",
    date: "",
    min: 0,
    dir: "",
    pool: "",
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: "2020-01-01",
    files: [
      { name: "synth.PDF", body: samplePdf() },
      { name: "invalid.pdf", body: Buffer.from("%PDF-1.7").toString("base64") },
    ],
  };
  await p.addInitScript(
    (snapshot) => {
      if (!localStorage.getItem("seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(snapshot));
        localStorage.setItem("seeded", "yes");
      }
    },
    { items: [doc], logs: [], timer: null, dark: true, pools: [], dirs: [] },
  );

  await p.goto(url);
  const d = p.locator("dialog");
  const press = (name, where = d) =>
    where.getByRole("button", { name, exact: true }).click();
  const visit = async () => {
    await press("菜单", p);
    await press("资料库", p.locator("aside"));
    await p.locator(".shelf-entry .progress-line").click();
  };
  await visit();
  assert.deepEqual(engines, [], "reader loaded before choosing a PDF");
  assert.equal(await d.locator(".pdf-text,canvas").count(), 0);
  await press("阅读 synth.PDF");
  await press("关闭阅读");
  await press("阅读 invalid.pdf");
  await d
    .locator(".pdf-reader [role=alert]")
    .waitFor({ timeout: 2500 })
    .catch(async (e) => {
      console.log(await d.locator(".pdf-reader").innerText());
      throw e;
    });
  await press("关闭阅读");
  await press("阅读 synth.PDF");
  const field = d.getByLabel("在这份 PDF 中查找");
  try {
    await field.waitFor();
  } catch (e) {
    console.log(await d.locator(".pdf-reader").innerText(), errors);
    throw e;
  }
  assert.equal(engines.length, hosted ? 1 : 0);
  await field.fill("阻抗匹配");
  await d.getByText("1 页匹配", { exact: false }).waitFor();
  await d.locator(".pdf-results button").click();
  assert.equal(await d.locator(".pdf-text mark").innerText(), "阻抗匹配");
  assert.equal(await d.locator(".pdf-text img").count(), 0);
  await field.fill("IMPEDANCE");
  await field.press("Enter");
  assert.equal(await d.locator(".pdf-text mark").count(), 2);
  await press("下一页");
  await d.getByText(/暂不支持 OCR/).waitFor();
  await p.waitForFunction(() => {
    const canvas = document.querySelector(".pdf-reader canvas");
    if (!canvas) return false;
    const [r, g, b] = canvas.getContext("2d").getImageData(50, 50, 1, 1).data;
    return r < 70 && g > 80 && b > 140;
  });
  assert.ok(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await press("上一页");
  await press("填入第 2 页进度");
  assert.equal(await d.getByLabel("当前位置").inputValue(), "2");
  assert.equal(await d.getByLabel("总数").inputValue(), "3");
  await press("保存学习记录");
  await d.waitFor({ state: "hidden" });
  await p.locator('main[aria-busy="false"]').waitFor();
  await p.reload();
  await visit();
  await press("阅读 synth.PDF");
  await field.waitFor();
  assert.equal(await d.getByLabel("PDF 页码").inputValue(), "2");
  assert.equal(await field.inputValue(), "");
  await field.fill("release");
  await field.press("Enter");
  await press("关闭阅读");
  assert.equal(await d.getByLabel("当前位置").inputValue(), "2");
  await press("取消");
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
  await p.close();
  console.log(
    "PASS " +
      (hosted ? "on-demand web" : "standalone offline") +
      " PDF, cancel, malformed input, search, highlight, vector preview, progress, restart",
  );
}
