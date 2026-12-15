// ==UserScript==
// @name         复旦论文阅读器 · 截图保存 PDF
// @namespace    local.fudan.thesis.screen-pdf
// @version      1.1.1
// @description  用 Chrome 当前标签页截图保存已正常显示的页面，保留页面水印。
// @match        https://drm.fudan.edu.cn/read/pdfindex*
// @match        https://webvpn.fudan.edu.cn/https/*/pdfindex*
// @updateURL    https://raw.githubusercontent.com/jacywallny/fudan-thesis-screen-pdf/main/fudan-thesis-screen-pdf.user.js
// @downloadURL  https://raw.githubusercontent.com/jacywallny/fudan-thesis-screen-pdf/main/fudan-thesis-screen-pdf.user.js
// @run-at       document-idle
// @noframes
// @grant        GM_addStyle
// ==/UserScript==

(() => {
  "use strict";

  const reader = document.querySelector("#jspPane");
  const pages = Array.from(reader?.querySelectorAll(".fwr_page_box") ?? []);
  if (!pages.length || document.querySelector("#fd-screen-pdf")) return;

  const toolbar = document.createElement("div");
  toolbar.id = "fd-screen-pdf";
  toolbar.innerHTML = `
    <span role="status" aria-live="polite"></span>
    <a hidden>重新下载 PDF</a>
    <button type="button">截图保存 PDF</button>
  `;
  const dialog = document.createElement("dialog");
  dialog.id = "fd-screen-pdf-form";
  dialog.innerHTML = `
    <form>
      <p>选好页码后，在 Chrome 中共享<strong>此标签页</strong>。保存期间保持页面大小和缩放不变。</p>
      <label>起始页 <input name="first" type="number" min="1" required></label>
      <label>结束页 <input name="last" type="number" min="1" required></label>
      <label>文件名 <input name="name" type="text" value="复旦学位论文" maxlength="100" required></label>
      <div class="controls">
        <button type="button" class="cancel">取消</button>
        <button type="submit">选择此标签页</button>
      </div>
    </form>
  `;
  GM_addStyle(`
    #fd-screen-pdf {
      position: fixed; top: 5px; right: 12px; z-index: 2147483600;
      display: flex; align-items: center; gap: 8px;
      font: 13px/1.4 system-ui, sans-serif; color: #123954;
    }
    #fd-screen-pdf span:not(:empty) {
      background: #fff; padding: 4px 8px; border-radius: 5px;
    }
    #fd-screen-pdf button, #fd-screen-pdf-form button {
      border: 1px solid #315b76; border-radius: 5px; background: #f0f8ff;
      color: #123954; padding: 4px 9px; cursor: pointer; font: inherit;
    }
    #fd-screen-pdf a {
      background: #fff; padding: 4px 8px; border-radius: 5px;
      color: #123954; text-decoration: underline;
    }
    #fd-screen-pdf-form {
      position: fixed; inset: 0; margin: auto; width: min(90vw, 390px);
      height: max-content; padding: 16px; border: 1px solid #315b76;
      border-radius: 8px; color: #123954; font: 14px/1.5 system-ui, sans-serif;
    }
    #fd-screen-pdf-form::backdrop { background: #142e4160; }
    #fd-screen-pdf-form p { margin: 0 0 12px; }
    #fd-screen-pdf-form label { display: block; margin: 8px 0; }
    #fd-screen-pdf-form input { margin-left: 6px; padding: 3px; }
    #fd-screen-pdf-form input[type=number] { width: 72px; }
    #fd-screen-pdf-form .controls { display: flex; justify-content: end; gap: 8px; }
  `);
  document.body.append(toolbar, dialog);

  const status = toolbar.querySelector("span");
  const downloadLink = toolbar.querySelector("a");
  const action = toolbar.querySelector("button");
  const form = dialog.querySelector("form");
  const firstInput = form.elements.namedItem("first");
  const lastInput = form.elements.namedItem("last");
  firstInput.max = lastInput.max = String(pages.length);
  firstInput.value = "1";
  lastInput.value = String(pages.length);
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let controller;

  action.addEventListener("click", () => {
    if (controller) {
      status.textContent = "正在停止…";
      controller.abort();
      return;
    }
    dialog.showModal();
  });
  dialog.querySelector(".cancel").addEventListener("click", () => dialog.close());
  form.addEventListener("input", () => lastInput.setCustomValidity(""));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (firstInput.valueAsNumber > lastInput.valueAsNumber) {
      lastInput.setCustomValidity("结束页必须大于或等于起始页");
      lastInput.reportValidity();
      return;
    }
    const name = form.elements.namedItem("name").value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().replace(/\.pdf$/i, "");
    dialog.close();
    void saveRange(firstInput.valueAsNumber, lastInput.valueAsNumber, name || "复旦学位论文");
  });

  function viewport() {
    const bounds = reader.getBoundingClientRect();
    return {
      left: Math.max(0, bounds.left),
      right: Math.min(innerWidth, bounds.left + reader.clientWidth),
      top: Math.max(0, bounds.top),
      bottom: Math.min(innerHeight, bounds.top + reader.clientHeight),
    };
  }

  function scrollToImage(element, offset = 0) {
    const delta = element.getBoundingClientRect().top + offset - viewport().top - 6;
    reader.scrollTo({ top: reader.scrollTop + delta, behavior: "instant" });
  }

  async function waitForImage(page, signal) {
    scrollToImage(page);
    const deadline = performance.now() + 18000;
    while (performance.now() < deadline) {
      signal.throwIfAborted();
      const image = page.querySelector(".fwr_page_bg_image");
      if (image?.complete && image.naturalWidth && image.getBoundingClientRect().height > 0) {
        const style = getComputedStyle(image);
        if (style.visibility === "visible" && Number(style.opacity) > 0) return image;
      }
      await delay(120);
    }
    throw new Error("正文未能在阅读器中显示。在线读到该页后可从这一页重试");
  }

  // 在工具栏外侧切换色块，拿到当前标签页的最新画面后再裁取正文。
  function makeFrameReader(video, marker, signal) {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    const sample = probe.getContext("2d", { willReadFrequently: true });
    const colors = [[240, 29, 133], [21, 221, 139], [52, 113, 248], [243, 181, 26]];
    const width = innerWidth;
    const height = innerHeight;
    let index = 0;
    return async () => {
      const color = colors[index++ % colors.length];
      marker.style.backgroundColor = `rgb(${color.join(",")})`;
      const deadline = performance.now() + 5500;
      while (performance.now() < deadline) {
        signal.throwIfAborted();
        if (innerWidth !== width || innerHeight !== height) {
          throw new Error("标签页的窗口大小或缩放发生了变化");
        }
        if (video.readyState >= 2) {
          const scale = { x: video.videoWidth / width, y: video.videoHeight / height };
          if (Math.abs(scale.x / scale.y - 1) < 0.025) {
            sample.drawImage(video, Math.floor(10 * scale.x), Math.floor(10 * scale.y),
              1, 1, 0, 0, 1, 1);
            const data = sample.getImageData(0, 0, 1, 1).data;
            if (color.every((value, channel) => Math.abs(data[channel] - value) < 50)) return scale;
          }
        }
        await delay(70);
      }
      throw new Error("未收到此标签页的画面。请共享当前论文标签页并保持打开");
    };
  }

  async function capturePage(page, video, readFrame, signal) {
    const image = await waitForImage(page, signal);
    const paper = document.createElement("canvas");
    const drawing = paper.getContext("2d", { alpha: false });
    let copied = 0;

    do {
      await delay(130);
      const scale = await readFrame();
      const rect = image.getBoundingClientRect();
      const view = viewport();
      const width = Math.round(rect.width * scale.x);
      const height = Math.round(rect.height * scale.y);
      if (rect.left < view.left - 1 || rect.right > view.right + 1) {
        throw new Error("正文两侧未完整显示。请将阅读器缩放改为「适合宽度」");
      }
      if (!copied) {
        paper.width = width;
        paper.height = height;
      } else if (paper.width !== width || paper.height !== height) {
        throw new Error("采集时正文尺寸发生变化");
      }
      const firstVisible = Math.max(0, Math.ceil((view.top - rect.top) * scale.y));
      const endVisible = Math.min(height, Math.floor((view.bottom - rect.top) * scale.y));
      if (firstVisible > copied || endVisible <= copied) {
        throw new Error("滚动位置不连续，当前页没有保存");
      }
      const count = endVisible - copied;
      drawing.drawImage(video,
        Math.round(rect.left * scale.x), Math.round(rect.top * scale.y) + copied,
        width, count, 0, copied, width, count);
      copied = endVisible;
      if (copied < height) scrollToImage(image, copied / scale.y - 28);
    } while (copied < paper.height);

    const jpeg = await new Promise((resolve) => paper.toBlob(resolve, "image/jpeg", 0.94));
    if (!jpeg) throw new Error("无法生成本页截图");
    return { jpeg, width: paper.width, height: paper.height };
  }

  // 每页直接嵌入浏览器生成的 RGB JPEG。交叉引用表记录对象的字节偏移。
  function buildImagePdf(captures) {
    const parts = [];
    const offsets = [0];
    const encoder = new TextEncoder();
    let length = 0;
    const append = (part) => {
      const bytes = typeof part === "string" ? encoder.encode(part) : part;
      parts.push(bytes);
      length += bytes instanceof Blob ? bytes.size : bytes.byteLength;
    };
    const object = (id, ...body) => {
      offsets[id] = length;
      append(`${id} 0 obj\n`);
      body.forEach(append);
      append("\nendobj\n");
    };

    append("%PDF-1.4\n");
    append(new Uint8Array([37, 226, 227, 207, 211, 10]));
    const kids = captures.map((_, index) => `${3 + 3 * index} 0 R`).join(" ");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Count ${captures.length} /Kids [${kids}] >>`);

    captures.forEach(({ jpeg, width, height }, index) => {
      const pageId = 3 + 3 * index;
      const imageId = pageId + 1;
      const contentId = pageId + 2;
      const pageWidth = width > height ? 841.89 : 595.28;
      const pageHeight = (pageWidth * height / width).toFixed(4);
      const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`;
      object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}]\n`
        + `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      object(imageId, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height}\n`
        + `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`,
        jpeg, "\nendstream");
      object(contentId, `<< /Length ${content.length} >>\nstream\n`, content, "endstream");
    });

    const xrefStart = length;
    append(`xref\n0 ${offsets.length}\n0000000000 65535 f\r\n`);
    for (const offset of offsets.slice(1)) {
      append(`${String(offset).padStart(10, "0")} 00000 n\r\n`);
    }
    append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
    return new Blob(parts, { type: "application/pdf" });
  }

  async function saveRange(first, last, name) {
    const attempt = new AbortController();
    controller = attempt;
    const oldScroll = reader.scrollTop;
    const marker = document.createElement("div");
    marker.setAttribute("aria-hidden", "true");
    marker.style.cssText = "position:fixed;top:4px;left:4px;width:12px;height:12px;z-index:2147483647;pointer-events:none";
    const video = document.createElement("video");
    video.muted = true;
    let stream;
    const captures = [];
    let failure = "";
    status.textContent = "请选择此标签页";
    action.textContent = "停止并保存已完成页";

    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("请用 Chrome 打开论文阅读器");
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24 }, displaySurface: "browser" },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
        surfaceSwitching: "exclude",
        monitorTypeSurfaces: "exclude",
      });
      attempt.signal.throwIfAborted();
      const track = stream.getVideoTracks()[0];
      if (track?.getSettings().displaySurface !== "browser") {
        throw new Error("请选择 Chrome 标签页");
      }
      track.addEventListener("ended", () => attempt.abort());
      document.body.append(marker);
      video.srcObject = stream;
      await video.play();
      const readFrame = makeFrameReader(video, marker, attempt.signal);
      await readFrame();

      for (let number = first; number <= last; number++) {
        attempt.signal.throwIfAborted();
        status.textContent = `正在保存第 ${number} 页（${number - first + 1}/${last - first + 1}）`;
        const capture = await capturePage(pages[number - 1], video, readFrame, attempt.signal);
        attempt.signal.throwIfAborted();
        captures.push(capture);
      }
    } catch (error) {
      if (attempt.signal.aborted) failure = "已停止";
      else if (!stream && error.name === "NotAllowedError") failure = "已取消标签页共享";
      else failure = `${error.message || "截图失败"}。未完成第 ${first + captures.length} 页`;
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      marker.remove();
      reader.scrollTo({ top: oldScroll, behavior: "instant" });
      action.textContent = "截图保存 PDF";
      controller = undefined;
    }

    if (!captures.length) {
      status.textContent = failure;
      return;
    }
    const completed = first + captures.length - 1;
    const partial = completed !== last;
    try {
      const nextUrl = URL.createObjectURL(buildImagePdf(captures));
      if (downloadLink.hasAttribute("href")) URL.revokeObjectURL(downloadLink.href);
      downloadLink.href = nextUrl;
      downloadLink.download = `${name} - 第${first}-${completed}页${partial ? "（部分）" : ""}.pdf`;
      downloadLink.hidden = false;
      downloadLink.click();
      if (partial) firstInput.value = String(completed + 1);
      status.textContent = partial
        ? `已生成第 ${first}–${completed} 页。${failure}`
        : `已生成第 ${first}–${completed} 页 PDF，请查看 Chrome 下载`;
    } catch {
      status.textContent = "Chrome 未能保存 PDF，请缩小页码范围后重试";
    }
  }
})();
