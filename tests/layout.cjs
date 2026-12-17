const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const file = "fudan-thesis-screen-pdf.user.js";
const src = process.env.FUDAN_TEST_BASELINE ? require("node:child_process").execFileSync(
  "git", ["show", "5bc7865:" + file], { encoding: "utf8" }
) : fs.readFileSync(require("node:path").join(__dirname, "..", file), "utf8");

async function run(mode) {
  const image = { complete: true, naturalWidth: 320, isConnected: true };
  const view = { left: 0, right: 400, top: 70.25, bottom: 470.25 };
  let scroll = 0, rows = 0, moves = 0;
  const ctx = {
    reader: { getElementsByClassName: () => [{}] },
    status: {}, delay: async () => {}, waitForImage: async () => { rows = scroll = 0; return image; },
    scrollToImage(_, offset) {
      moves++;
      if (mode === "stuck" || (mode === "late" && moves === 1)) return;
      scroll = Math.round(offset - 6) + (mode === "overshoot" && moves === 1 ? 60 : 0);
    },
    document: { createElement: () => ({
      getContext: () => ({
        drawImage(_, x, y, w, count, dx, dest) {
          assert.equal(dest, rows);
          assert.equal(y - 70 + scroll, rows);
          assert.ok(y >= 70 && y + count <= 470);
          rows += count;
        }
      }),
      toBlob(resolve) { resolve({}); }
    }) }
  };
  const capture = vm.runInNewContext(src.slice(src.indexOf("  class PageLayoutChanged"),
    src.indexOf("  function buildImagePdf")) + "\ncaptureStablePage", ctx);
  const result = await capture(1, {}, async () => ({
    scale: { x: 1, y: 1 }, view,
    rect: { left: 0, right: 320, width: 320, height: 1200, top: view.top - scroll }
  }), {}, "");
  assert.equal(result.height, 1200);
  assert.equal(rows, 1200);
}
for (const mode of ["aligned", "late", "overshoot"]) test(mode, () => run(mode));
test("stuck scroll never exports an incomplete page", () =>
  assert.rejects(run("stuck"), /未显示新内容/));
