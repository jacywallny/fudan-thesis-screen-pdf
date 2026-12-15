// Run with node --test tests/capture.cjs in an environment with Playwright Chromium.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// Only the shared tab is simulated. Use Chromium's real video, canvas, IndexedDB and downloads.
function setup() {
  window.GM_addStyle = css => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
  };
  const reader = document.querySelector("#jspPane");
  for (const color of ["red", "green", "blue", "orange", "purple", "cyan"]) {
    const page = document.createElement("div");
    page.className = "fwr_page_box";
    const image = new Image();
    image.className = "fwr_page_bg_image";
    image.src = "data:image/svg+xml," + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="600"><rect width="320" height="600" fill="${color}"/></svg>`);
    page.append(image);
    reader.append(page);
  }
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(30);
    const [track] = stream.getVideoTracks();
    window.track = track;
    track.getSettings = () => ({ displaySurface: "browser" });
    function paint() {
      if (track.readyState === "ended") return;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const el of document.querySelectorAll("img, body > div[aria-hidden]")) {
        const { x, y, width, height } = el.getBoundingClientRect();
        if (el instanceof Image) ctx.drawImage(el, x, y, width, height);
        else {
          ctx.fillStyle = el.style.backgroundColor;
          ctx.fillRect(x, y, width, height);
        }
      }
      requestAnimationFrame(paint);
    }
    paint();
    return stream;
  };
  window.pdfCount = window.reads = 0;
  const create = URL.createObjectURL;
  URL.createObjectURL = blob => {
    if (blob.type === "application/pdf") window.pdfCount++;
    return create(blob);
  };
  const getAll = IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll = function (...args) {
    window.reads++;
    return getAll.apply(this, args);
  };
}

async function cachedPages(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open("fudan-thesis-screen-pdf");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("progress");
      const keys = tx.objectStore("progress").getAllKeys();
      tx.oncomplete = () => { req.result.close(); resolve(keys.result.map(([, n]) => n)); };
      tx.onabort = () => reject(tx.error);
    };
  }));
}

async function fixture(t, fid = "test", context) {
  if (!context) {
    context = await browser.newContext();
    t.after(() => context.close());
  }
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const files = [];
  page.on("download", file => files.push(file));
  await page.route("http://localhost/**", route => route.fulfill({
    contentType: "text/html",
    body: '<style>#jspPane{margin:70px auto;width:400px;height:400px;overflow:auto}img{display:block}</style><div id="jspPane"></div>',
  }));
  async function open() {
    await page.goto("http://localhost/?fid=" + fid);
    await page.evaluate(setup);
    await page.addScriptTag({ path: path.join(__dirname, "../fudan-thesis-screen-pdf.user.js") });
    await page.waitForSelector(".capture-pdf:enabled");
  }
  await open();
  const resume = page.locator(".resume-pdf");
  const status = page.locator("[role=status]");
  async function start(batch = "") {
    await page.click(".capture-pdf");
    if (await page.isVisible("[name=replace]")) await page.check("[name=replace]");
    await page.fill("[name=first]", "2");
    await page.fill("[name=last]", "6");
    await page.fill("[name=batch]", batch);
    await page.click("button[type=submit]");
  }
  async function paused(next) {
    await resume.waitFor();
    assert.equal(await resume.textContent(), `继续上次截图（第 ${next} 页）`);
    assert.equal(files.length, 0);
    assert.equal(await page.evaluate(() => window.pdfCount), 0);
    assert.equal(await page.isVisible(".save-pdf"), false);
  }
  async function finish() {
    const file = files[0] || await page.waitForEvent("download");
    assert.match(file.suggestedFilename(), /第2-6页\.pdf$/);
    const pdf = await (await file.createReadStream()).toArray();
    assert.match(Buffer.concat(pdf).toString("latin1"), /\/Count 5 /);
    assert.equal(files.length, 1);
    assert.equal(await page.evaluate(() => window.pdfCount), 1);
    await page.waitForSelector(".save-pdf:visible");
    assert.equal(await resume.isVisible(), false);
    return file;
  }
  return { page, files, open, start, resume, status, paused, finish };
}

test("three batches across refresh produce one complete PDF", async t => {
  const { page, files, open, start, resume, paused, finish } = await fixture(t);
  await start("2");
  await paused(4);
  assert.equal(await page.evaluate(() => window.reads), 0);
  await open();
  await resume.click();
  await paused(6);
  assert.equal(await page.evaluate(() => window.reads), 0);
  await resume.click();
  const file = await finish();
  if (process.env.TEST_PDF) await file.saveAs(process.env.TEST_PDF);
  assert.equal(await page.evaluate(() => window.reads), 1);
  assert.deepEqual(await cachedPages(page), []);
  const preview = await page.evaluate(async () => {
    const url = document.querySelector("#fd-screen-pdf a").href;
    return (await (await fetch(url)).blob()).size;
  });
  assert.equal(preview, (await (await file.createReadStream()).toArray()).reduce((n, buf) => n + buf.length, 0));
  await page.evaluate(() => { window.showSaveFilePicker = undefined; });
  await page.click(".save-pdf");
  if (files.length === 1) await page.waitForEvent("download");
  assert.equal(files.length, 2);
  await open();
  assert.equal(await resume.isVisible(), false);
  assert.equal(await page.isVisible(".save-pdf"), false);
  assert.equal(files.length, 2);
});

for (const reason of ["pause", "disconnect", "layout error"]) {
  test(reason + " only stages whole pages, then resumes", async t => {
    const { page, start, resume, paused, finish, status } = await fixture(t);
    await start();
    await status.filter({ hasText: "正在截图第 3 页" }).waitFor();
    if (reason === "pause") await page.locator(".capture-pdf").evaluate(el => el.click());
    if (reason === "disconnect") await page.evaluate(() => window.track.dispatchEvent(new Event("ended")));
    if (reason === "layout error") await page.evaluate(() => document.querySelector("#jspPane").style.width = "240px");
    await paused(3);
    await page.evaluate(() => document.querySelector("#jspPane").style.width = "400px");
    await resume.click();
    await finish();
  });
}

async function failNextWrite(page) {
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (store, mode, ...rest) {
      if (mode === "readwrite") {
        IDBDatabase.prototype.transaction = transaction;
        throw new DOMException("full", "QuotaExceededError");
      }
      return transaction.call(this, store, mode, ...rest);
    };
  });
}

test("failed persistent write preserves prefix in this tab", async t => {
  const { page, start, resume, paused, finish, status } = await fixture(t);
  await start("2");
  await paused(4);
  await failNextWrite(page);
  await resume.click();
  await paused(6);
  assert.match(await status.textContent(), /请勿刷新/);
  assert.deepEqual(await cachedPages(page), [0, 2, 3]);
  await resume.click();
  await finish();
  assert.deepEqual(await cachedPages(page), []);
});

test("without a document identifier, resume in memory", async t => {
  const { start, resume, paused, finish, status } = await fixture(t, "");
  await start("3");
  await paused(5);
  assert.match(await status.textContent(), /请勿刷新/);
  await resume.click();
  await finish();
});

test("a stale tab cannot overwrite another tab's batch or download a partial file", async t => {
  const a = await fixture(t);
  await a.start("2");
  await a.paused(4);
  const b = await fixture(t, "test", a.page.context());
  await b.resume.click();
  await b.paused(6);
  await a.resume.click();
  await a.status.filter({ hasText: "另一标签页" }).waitFor();
  assert.equal(a.files.length, 0);
  await a.open();
  await a.paused(6);
});

test("cancelling a replacement before the first page keeps the previous job", async t => {
  const { page, start, paused, open, status } = await fixture(t);
  await start("2");
  await paused(4);
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException("cancel", "NotAllowedError"); };
  });
  await start();
  await status.filter({ hasText: "已取消标签页共享" }).waitFor();
  await open();
  await paused(4);
});

test("missing cached page blocks export", async t => {
  const { page, start, paused, resume, status, files } = await fixture(t);
  await start("3");
  await paused(5);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open("fudan-thesis-screen-pdf");
    req.onsuccess = () => {
      const tx = req.result.transaction("progress", "readwrite");
      const store = tx.objectStore("progress");
      const keys = store.getAllKeys();
      keys.onsuccess = () => store.delete(keys.result.find(([, n]) => n === 3));
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await resume.click();
  await status.filter({ hasText: "缓存页码不完整" }).waitFor();
  assert.equal(files.length, 0);
  assert.equal(await page.evaluate(() => window.pdfCount), 0);
  assert.deepEqual(await cachedPages(page), [0, 2, 4, 5, 6]);
});

test("cleanup leaves another document's partial job intact", async t => {
  const a = await fixture(t);
  await a.start("2");
  await a.paused(4);
  const b = await fixture(t, "second", a.page.context());
  await b.start();
  await b.finish();
  assert.deepEqual(await cachedPages(a.page), [0, 2, 3]);
  await a.open();
  await a.paused(4);
});

test("a memory-only continuation cannot clear a newer checkpoint from another tab", async t => {
  const a = await fixture(t);
  await a.start("2");
  await a.paused(4);
  await failNextWrite(a.page);
  await a.resume.click();
  await a.paused(6);
  const b = await fixture(t, "test", a.page.context());
  await b.resume.click();
  await b.paused(6);
  await a.resume.click();
  await a.finish();
  assert.match(await a.status.textContent(), /未清理其他进度/);
  assert.deepEqual(await cachedPages(b.page), [0, 2, 3, 4, 5]);
});

test("cleanup failure leaves the exported PDF usable and reports the error", async t => {
  const { page, start, status, finish } = await fixture(t);
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => {
      const url = create(blob);
      IDBObjectStore.prototype.delete = function () { if (arguments[0] instanceof IDBKeyRange) this.transaction.abort(); };
      return url;
    };
  });
  await start();
  await finish();
  assert.match(await status.textContent(), /暂存清理失败/);
  assert.deepEqual(await cachedPages(page), [0, 2, 3, 4, 5, 6]);
});

test("failed PDF creation keeps every page for retry", async t => {
  const { page, start, finish, resume, status, open, files } = await fixture(t);
  await page.evaluate(() => { URL.createObjectURL = () => { throw new Error("URL failure"); }; });
  await start();
  await status.filter({ hasText: "URL failure" }).waitFor();
  assert.equal(files.length, 0);
  assert.deepEqual(await cachedPages(page), [0, 2, 3, 4, 5, 6]);
  await open();
  await resume.click();
  await finish();
  assert.deepEqual(await cachedPages(page), []);
});
