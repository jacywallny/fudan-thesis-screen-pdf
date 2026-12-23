// ==UserScript==
// @name         复旦论文阅读器 · 截图保存 PDF
// @namespace    local.fudan.thesis.screen-pdf
// @version      1.4.4
// @description  用 Chrome 当前标签页逐页截图，保留水印，支持分批暂存和续截，截完后一次下载 PDF。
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
    <button type="button" class="clear-pdf" hidden>已保存，清除暂存</button>
    <button type="button" class="save-pdf" hidden>另存 PDF</button>
    <a target="_blank" rel="noopener" hidden>打开 PDF</a>
    <button type="button" class="whole-page" title="只补拍下一页。必要时暂时缩小，补拍后恢复原缩放" hidden>整页补截</button>
    <button type="button" class="resume-pdf" hidden>继续上次截图</button>
    <button type="button" class="capture-pdf">截图保存 PDF</button>
  `;
  const dialog = document.createElement("dialog");
  dialog.id = "fd-screen-pdf-form";
  dialog.innerHTML = `
    <form>
      <p>在 Chrome 中共享<strong>此标签页</strong>。中途只暂存，截完所选范围后合成一份 PDF。</p>
      <label>起始页 <input name="first" type="number" min="1" required></label>
      <label>结束页 <input name="last" type="number" min="1" required></label>
      <label>每批页数 <input name="batch" type="number" min="1" placeholder="可选"> 留空连续截完</label>
      <label>文件名 <input name="name" type="text" value="复旦学位论文" maxlength="100" required></label>
      <label>JPEG 质量 <select name="quality">
        <option value="0.85">经济 85%</option>
        <option value="0.94" selected>高清 94%</option>
        <option value="0.98">超清 98%</option>
      </select></label>
      <label><input type="checkbox" name="hideCursor" checked> 截图时隐藏阅读区鼠标</label>
      <label><input type="checkbox" name="autoWhole" checked> 拼接反复失败时自动整页补截，可能降低该页分辨率</label>
      <label class="stream-option"><input type="checkbox" name="stream"> 大文件模式，截完点「分段写入 PDF」选择保存位置</label>
      <label class="replace-progress" hidden><input name="replace" type="checkbox"> 截完第一页后替换上次的截图进度</label>
      <div class="controls">
        <button type="button" class="cancel">取消</button>
        <button type="submit">选择此标签页</button>
      </div>
    </form>
  `;
  GM_addStyle(`
    #jspPane.fd-screen-pdf-hide-cursor, #jspPane.fd-screen-pdf-hide-cursor * { cursor: none !important; }
    #fd-screen-pdf {
      position: fixed; top: 5px; right: 12px; z-index: 2147483600;
      display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 24px);
      font: 13px/1.4 system-ui, sans-serif; color: #123954;
    }
    #fd-screen-pdf span:not(:empty) {
      background: #fff; padding: 4px 8px; border-radius: 5px;
    }
    #fd-screen-pdf.busy span {
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      background: linear-gradient(to right, #bde9df var(--done, 0%), white var(--done, 0%));
    }
    #fd-screen-pdf:not(.busy) { flex-wrap: wrap; justify-content: flex-end; }
    #fd-screen-pdf button, #fd-screen-pdf a { white-space: nowrap; }
    #fd-screen-pdf button, #fd-screen-pdf-form button {
      border: 1px solid #315b76; border-radius: 5px; background: #f0f8ff;
      color: #123954; padding: 4px 9px; cursor: pointer; font: inherit;
    }
    #fd-screen-pdf a {
      background: #fff; padding: 4px 8px; border-radius: 5px;
      color: #123954; text-decoration: underline;
    }
    #fd-screen-pdf [hidden], #fd-screen-pdf-form [hidden] { display: none !important; }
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
  const previewLink = toolbar.querySelector("a");
  const saveButton = toolbar.querySelector(".save-pdf");
  const clearButton = toolbar.querySelector(".clear-pdf");
  const wholePageButton = toolbar.querySelector(".whole-page");
  const resumeButton = toolbar.querySelector(".resume-pdf");
  const action = toolbar.querySelector(".capture-pdf");
  const form = dialog.querySelector("form");
  const firstInput = form.elements.namedItem("first");
  const lastInput = form.elements.namedItem("last");
  const replaceInput = form.elements.namedItem("replace");
  const nameInput = form.elements.namedItem("name");
  const streamInput = form.elements.namedItem("stream");
  dialog.querySelector(".stream-option").hidden = !window.showSaveFilePicker;
  function suggestedName() {
    const title = document.querySelector('meta[name="citation_title"]')?.content ||
      document.querySelector("#paperTitle, .paper-title, .thesis-title")?.innerText || document.title;
    if (/https?:\/\//i.test(title)) return "复旦学位论文";
    return title.replace(/^(复旦大学版权系统|WebVPN)\s*[-|—_：:]?\s*/i, "")
      .replace(/\s*[-|—_]\s*(复旦大学版权系统|WebVPN|论文阅读器).*$/i, "")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().replace(/\.pdf$/i, "")
      .slice(0, 100) || "复旦学位论文";
  }
  firstInput.max = lastInput.max = String(pages.length);
  firstInput.value = "1";
  lastInput.value = String(pages.length);
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let controller;
  let latestPdf;
  let storage;
  let savedJob;
  let persistedJob;
  let memoryPages;
  action.disabled = true;
  void openProgress().then(async (backend) => {
    storage = backend;
    if (storage) persistedJob = savedJob = (await readProgress()).job;
    updateResumeButton();
  }).catch(() => {
    storage = undefined;
  }).finally(() => {
    if (!storage) {
      memoryPages = [];
      status.textContent = "浏览器缓存不可用，仅能在本标签页续截，请勿刷新";
    }
    action.disabled = false;
  });

  async function openProgress() {
    const fid = document.querySelector("#fid")?.value || new URL(location.href).searchParams.get("fid");
    if (!fid || !window.indexedDB || !crypto.subtle) return;
    // 只保存论文标识的摘要，便于在刷新后匹配，不保存阅读地址。
    const bytes = new TextEncoder().encode(fid);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const key = Array.from(new Uint8Array(digest), (part) => part.toString(16).padStart(2, "0")).join("");
    const db = await new Promise((resolve, reject) => {
      const opening = window.indexedDB.open("fudan-thesis-screen-pdf", 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore("progress");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
      opening.onblocked = () => reject(new Error("浏览器的截图缓存被占用"));
    });
    return { db, key, range: IDBKeyRange.bound([key, 1], [key, Infinity]) };
  }

  function readProgress(range) {
    return new Promise((resolve, reject) => {
      const { db, key } = storage;
      const transaction = db.transaction("progress");
      const store = transaction.objectStore("progress");
      const job = store.get([key, 0]);
      const records = range && store.getAll(range);
      transaction.oncomplete = () => resolve({ job: job.result, records: records ? records.result : [] });
      transaction.onabort = () => reject(transaction.error);
    });
  }

  class ProgressChanged extends Error {}

  // 写入和清理都在同一笔事务内核对任务及页码，避免覆盖另一标签页的新进度。
  function changeProgress(previous, change) {
    return new Promise((resolve, reject) => {
      const { db, key, range } = storage;
      const transaction = db.transaction("progress", "readwrite", { durability: "strict" });
      const store = transaction.objectStore("progress");
      const check = store.get([key, 0]);
      let conflict = false;
      check.onsuccess = () => {
        const current = check.result;
        if (current?.id !== previous?.id || current?.completed !== previous?.completed) {
          conflict = true;
          transaction.abort();
          return;
        }
        change(store, key, range);
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(conflict
        ? new ProgressChanged("另一标签页已更新截图进度，请刷新页面")
        : new Error("浏览器未能更新续截进度"));
    });
  }

  // 每块单独核对任务和页序，避免跨标签页替换时混入另一份论文。
  async function* captureBlocks(job) {
    for (let first = job.first; first <= job.completed; first += 8) {
      const completed = Math.min(first + 7, job.completed);
      let records;
      if (memoryPages) {
        records = memoryPages.slice(first - job.first, completed - job.first + 1);
      } else {
        const { key } = storage;
        const stored = await readProgress(IDBKeyRange.bound([key, first], [key, completed]));
        if (stored.job?.id !== job.id || stored.job.completed !== job.completed) {
          throw new ProgressChanged("截图进度已变化，请刷新页面");
        }
        records = stored.records;
      }
      yield restoreCaptures({ first, completed }, records);
    }
  }

  async function stagePage(job, capture) {
    const replacing = savedJob?.id !== job.id;
    if (!memoryPages) {
      try {
        await changeProgress(savedJob, (store, key, range) => {
          if (replacing) store.delete(range);
          store.put({ page: job.completed, ...capture }, [key, job.completed]);
          store.put(job, [key, 0]);
        });
        persistedJob = job;
      } catch (error) {
        if (error instanceof ProgressChanged) throw error;
        // 写入失败时先取回已提交的前缀，避免丢页或导出残缺文件。
        const prefix = [];
        if (!replacing) {
          for await (const block of captureBlocks(savedJob)) prefix.push(...block);
        }
        memoryPages = prefix;
      }
    }
    if (memoryPages) {
      if (replacing) memoryPages = [];
      memoryPages.push({ page: job.completed, ...capture });
    }
    if (replacing && latestPdf) {
      URL.revokeObjectURL(latestPdf.url);
      latestPdf = undefined;
      previewLink.removeAttribute("href");
    }
    savedJob = job;
  }

  async function clearCompleted(job) {
    if (savedJob?.id !== job.id || job.completed !== job.last) return;
    if (persistedJob?.id === job.id) {
      await changeProgress(persistedJob, (store, key, range) => {
        store.delete(range);
        store.delete([key, 0]);
      });
      persistedJob = undefined;
      memoryPages = undefined;
    } else if (memoryPages) {
      memoryPages = [];
    }
    savedJob = undefined;
  }

  function updateResumeButton() {
    previewLink.hidden = saveButton.hidden = !!controller || !latestPdf;
    clearButton.hidden = !!controller || !latestPdf || savedJob?.id !== latestPdf.jobId;
    resumeButton.hidden = !savedJob || !!controller ||
      (savedJob.completed === savedJob.last && latestPdf?.jobId === savedJob.id);
    wholePageButton.hidden = !!controller || !savedJob || savedJob.completed >= savedJob.last;
    if (!savedJob) return;
    wholePageButton.textContent = `整页补截（第 ${savedJob.completed + 1} 页）`;
    resumeButton.textContent = savedJob.completed < savedJob.last
      ? `继续上次截图（第 ${savedJob.completed + 1} 页）`
      : savedJob.stream && window.showSaveFilePicker ? "分段写入 PDF" : "下载完整 PDF";
  }

  function restoreCaptures(job, records) {
    const count = job.completed - job.first + 1;
    if (count !== records.length || records.some((record, index) =>
      record.page !== job.first + index || !record.jpeg?.size || !record.width || !record.height)) {
      throw new Error("缓存页码不完整，请新建截图任务");
    }
    return records;
  }

  resumeButton.addEventListener("click", () => {
    if (!savedJob || controller || action.disabled) return;
    if (savedJob.completed < savedJob.last) {
      void saveRange(savedJob);
      return;
    }
    if (savedJob.stream && window.showSaveFilePicker) void saveToFile(savedJob);
    else void exportCompleted(savedJob);
  });

  wholePageButton.addEventListener("click", () => {
    if (!savedJob || savedJob.completed >= savedJob.last || controller || action.disabled) return;
    void saveRange(savedJob, true);
  });

  function lockExport(locked) {
    action.disabled = saveButton.disabled = resumeButton.disabled = clearButton.disabled = wholePageButton.disabled = locked;
  }

  async function acknowledge(job) {
    if (!job) return;
    try {
      await clearCompleted(job);
      status.textContent = "已保存，已清除本次暂存" + reviewNote(job);
    } catch (error) {
      status.textContent = error instanceof ProgressChanged
        ? "文件已保存，未清理其他进度" : "文件已保存，暂存清理失败，可重试";
    }
    updateResumeButton();
  }

  clearButton.addEventListener("click", async () => {
    if (action.disabled || controller || latestPdf?.jobId !== savedJob?.id) return;
    lockExport(true);
    try { await acknowledge(savedJob); } finally { lockExport(false); }
  });

  saveButton.addEventListener("click", () => {
    const pdf = latestPdf;
    if (!pdf || controller || action.disabled) return;
    if (!window.showSaveFilePicker) {
      downloadWithFeedback(pdf);
      return;
    }
    void saveToFile(savedJob, pdf);
  });

  function filename(job) {
    return `${job.name} - 第${job.first}-${job.last}页.pdf`;
  }

  async function saveToFile(job, pdf) {
    lockExport(true);
    let writer;
    try {
      const file = await window.showSaveFilePicker({
        suggestedName: pdf?.filename ?? filename(job),
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
      writer = await file.createWritable();
      if (pdf) await writer.write(pdf.blob);
      else await buildImagePdf(job, writer);
      await writer.close();
      status.textContent = `已保存 ${file.name}`;
      await acknowledge(job);
    } catch (error) {
      if (writer) await writer.abort().catch(() => {});
      if (error.name === "SecurityError" && !writer) {
        if (pdf) downloadWithFeedback(pdf);
        else await exportCompleted(job, true);
      } else {
        status.textContent = error.name === "AbortError"
          ? "已取消另存，PDF 仍可重新保存"
          : `未能写入文件，可重试。${error.message || ""}`;
        if (memoryPages && savedJob) status.textContent += "。仅本标签页暂存，请勿刷新";
      }
    } finally {
      lockExport(false);
    }
  }
  previewLink.addEventListener("click", (event) => event.stopPropagation());

  function downloadWithFeedback(pdf) {
    try {
      requestBrowserDownload(pdf);
      status.textContent = savedJob ? "已请求下载，请确认文件已保存后再清除暂存" : "已再次请求下载";
    } catch {
      status.textContent = "浏览器未能触发下载。请点「打开 PDF」后保存";
    }
  }

  function requestBrowserDownload(pdf) {
    const link = document.createElement("a");
    link.href = pdf.url;
    link.download = pdf.filename;
    link.hidden = true;
    // 避免下载点击冒泡到阅读器的链接处理器。
    link.addEventListener("click", (event) => event.stopPropagation());
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  }

  action.addEventListener("click", () => {
    if (controller) {
      status.textContent = "正在暂停…";
      controller.abort();
      return;
    }
    dialog.querySelector(".replace-progress").hidden = !savedJob;
    replaceInput.required = !!savedJob;
    replaceInput.checked = false;
    if (nameInput.value === nameInput.defaultValue) nameInput.value = suggestedName();
    dialog.showModal();
  });
  dialog.querySelector(".cancel").addEventListener("click", () => dialog.close());
  form.addEventListener("input", () => lastInput.setCustomValidity(""));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (controller || action.disabled) return;
    if (firstInput.valueAsNumber > lastInput.valueAsNumber) {
      lastInput.setCustomValidity("结束页必须大于或等于起始页");
      lastInput.reportValidity();
      return;
    }
    const name = form.elements.namedItem("name").value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().replace(/\.pdf$/i, "");
    if (savedJob && !replaceInput.checked) return;
    dialog.close();
    const first = firstInput.valueAsNumber;
    void saveRange({
      id: crypto.randomUUID(), first, last: lastInput.valueAsNumber, completed: first - 1,
      name: name || "复旦学位论文", batchSize: form.elements.namedItem("batch").valueAsNumber || 0,
      quality: Number(form.elements.namedItem("quality").value), stream: streamInput.checked, bytes: 0,
      autoWhole: form.elements.namedItem("autoWhole").checked,
      hideCursor: form.elements.namedItem("hideCursor").checked,
    });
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
    throw new ImageTimeout("等待正文图片超时");
  }

  // 两端的标记同时出现在视频帧中，才能用当前视口坐标裁切。
  function makeFrameReader(video, markers, signal) {
    const probe = document.createElement("canvas");
    probe.width = 2;
    probe.height = 1;
    const sample = probe.getContext("2d", { willReadFrequently: true });
    const colors = [[240, 29, 133], [21, 221, 139], [52, 113, 248], [243, 181, 26]];
    let index = 0;
    return async (image) => {
      let previousLayout;
      let expectedColors;
      const deadline = performance.now() + 6500;
      while (performance.now() < deadline) {
        signal.throwIfAborted();
        const width = innerWidth;
        const height = innerHeight;
        const rect = image?.getBoundingClientRect();
        const view = viewport();
        const imageGeometry = rect ? [rect.left, rect.top, rect.width, rect.height] : [];
        const layout = [width, height, devicePixelRatio, view.left, view.top, view.right, view.bottom,
          ...imageGeometry].join(",");
        if (layout !== previousLayout) {
          previousLayout = layout;
          expectedColors = [colors[index % colors.length], colors[(index + 2) % colors.length]];
          index++;
          markers.forEach((marker, side) => {
            marker.style.backgroundColor = `rgb(${expectedColors[side].join(",")})`;
          });
          await delay(70);
          continue;
        }

        if (video.readyState >= 2) {
          const scale = { x: video.videoWidth / width, y: video.videoHeight / height };
          if (Math.abs(scale.x / scale.y - 1) < 0.025) {
            markers.forEach((marker, side) => {
              const box = marker.getBoundingClientRect();
              const centerX = Math.floor((box.left + box.width / 2) * scale.x);
              const centerY = Math.floor((box.top + box.height / 2) * scale.y);
              sample.drawImage(video, centerX, centerY, 1, 1, side, 0, 1, 1);
            });
            const data = sample.getImageData(0, 0, 2, 1).data;
            if (expectedColors.every((color, side) => color.every((value, channel) =>
              Math.abs(data[side * 4 + channel] - value) < 58))) {
              return { scale, rect, view };
            }
          }
        }
        await delay(70);
      }
      throw new Error("未收到此标签页的画面。请共享当前论文标签页并保持打开");
    };
  }

  class PageLayoutChanged extends Error {}
  class SeamMismatch extends PageLayoutChanged {}
  class ImageTimeout extends Error {}
  class PageDoesNotFit extends Error {}

  async function withCaptureDeadline(work, signal, ms, message) {
    signal.throwIfAborted();
    let timer;
    let onAbort;
    const stop = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([work(), stop]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }

  // 只读取缩略采样，避免将整张高清画布复制到 JS 内存。
  function samplePixels(source, x, y, width, height, cols, rows) {
    const canvas = document.createElement("canvas");
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, x, y, width, height, 0, 0, cols, rows);
    return ctx.getImageData(0, 0, cols, rows).data;
  }

  function difference(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) {
      sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    }
    return sum / (a.length / 4 * 3);
  }

  function checkSeam(paper, video, left, top, copied, overlap) {
    // 避开上下边界，给浏览器缩放、抗锯齿和视频压缩留余量。
    const rows = Math.min(48, overlap) - 4;
    if (rows < 6) throw new PageLayoutChanged("两段截图重叠不足");
    const y = copied - rows - 2;
    const before = samplePixels(paper, 0, y, paper.width, rows, 160, 8);
    const after = samplePixels(video, left, top + y, paper.width, rows, 160, 8);
    const error = difference(before, after);
    if (error > 12) throw new SeamMismatch(`拼接处画面不一致（第 ${copied} 行，差异 ${error.toFixed(1)}/12）`);
  }

  function inspectPage(paper, previous) {
    const thumb = samplePixels(paper, 0, 0, paper.width, paper.height, 64, 80);
    let ink = 0;
    for (let i = 0; i < thumb.length; i += 4) {
      if (Math.min(thumb[i], thumb[i + 1], thumb[i + 2]) < 235) ink++;
    }
    const warning = ink < 4 ? "疑似空白" :
      previous && difference(previous, thumb) < 0.35 ? "疑似与上页重复" : "";
    return { thumb, warning };
  }

  async function capturePage(page, video, readFrame, signal, job, layoutAttempt, report, wholePage = false) {
    const image = await waitForImage(page, signal);
    // DOM 图片已加载时，标签页的最新一帧可能还在绘制滚动前的区域。
    await delay(100);
    const paper = document.createElement("canvas");
    try {
      const drawing = paper.getContext("2d", { alpha: false });
      let copied = 0;
      let corrections = 0;
      let seamRetries = 0;
      // 同一接缝反复失败时，改变每段末尾及重叠宽度，让接缝落到其他行。
      const bottomMargin = [0, 0.12, 0.22, 0.07][layoutAttempt];
      const overlapRatio = [0.12, 0.24, 0.38, 0.48][layoutAttempt];

      do {
        const { scale, rect, view } = await readFrame(image);
        signal.throwIfAborted();
        if (!image.isConnected || !image.complete || !image.naturalWidth || !rect.width || !rect.height) {
          throw new PageLayoutChanged("正文图片正在重新加载");
        }
        const width = Math.round(rect.width * scale.x);
        const height = Math.round(rect.height * scale.y);
        const left = Math.round(rect.left * scale.x);
        const top = Math.round(rect.top * scale.y);
        const viewHeight = view.bottom - view.top;
        const overlap = Math.min(viewHeight * 0.5, Math.max(36, viewHeight * overlapRatio));
        // 裁切和可见区使用同一像素边界，避免贴顶时因 ceil/round 相差一行。
        const firstVisible = Math.max(0, Math.round(view.top * scale.y) - top);
        const endVisible = Math.min(height, Math.round(view.bottom * scale.y) - top);
        if (wholePage) {
          const sidesVisible = left >= Math.round(view.left * scale.x) &&
            left + width <= Math.round(view.right * scale.x);
          if (sidesVisible && !firstVisible && endVisible === height) {
            // 直接使用这一帧的整页，任何尺寸不完整的画面都不进入暂存。
            paper.width = width;
            paper.height = height;
            drawing.drawImage(video, left, top, width, height, 0, 0, width, height);
            break;
          }
          if (corrections++ === 0 && sidesVisible && height <= Math.round(viewHeight * scale.y)) {
            scrollToImage(image, 6);
            await delay(150);
            continue;
          }
          throw new PageDoesNotFit();
        }
        if (rect.left < view.left - 1 || rect.right > view.right + 1) {
          throw new Error("正文两侧未完整显示。请将阅读器缩放改为「适合宽度」或更小的百分比");
        }
        if (!copied) {
          paper.width = width;
          paper.height = height;
        } else if (paper.width !== width || paper.height !== height) {
          throw new PageLayoutChanged(`截图尺寸变化（${paper.width}×${paper.height} → ${width}×${height}）`);
        }
        const end = endVisible === height ? height : endVisible - Math.floor(viewHeight * scale.y * bottomMargin);
        if (firstVisible > copied || end <= copied ||
            (copied && copied - firstVisible < Math.min(copied, 10))) {
          // 图片加载可能移动页框，按实际正文位置重新对齐尚未复制的行。
          if (corrections++ < 2) {
            scrollToImage(image, copied / scale.y - (copied ? overlap : 0));
            await delay(150);
            continue;
          }
          const reason = firstVisible > copied
            ? `滚动越过了正文 ${firstVisible - copied} 像素`
            : end <= copied ? `滚动后未显示新内容（已截 ${copied}/${height} 行）` : "两段截图重叠不足";
          throw new PageLayoutChanged(reason);
        }
        if (copied) {
          try {
            checkSeam(paper, video, left, top, copied, copied - firstVisible);
          } catch (error) {
            if (!(error instanceof SeamMismatch) || seamRetries++ >= 2) throw error;
            // 保留已通过检查的行。下次 readFrame 会发出新的颜色标记。
            report(error.message + "，等待同一位置的新画面");
            continue;
          }
        }
        corrections = seamRetries = 0;
        const count = end - copied;
        drawing.drawImage(video, left, top + copied, width, count, 0, copied, width, count);
        copied = end;
        if (copied < height) scrollToImage(image, copied / scale.y - overlap);
      } while (copied < paper.height);

      const inspection = inspectPage(paper, job.thumb);
      const { width, height } = paper;
      const jpeg = await withCaptureDeadline(
        () => new Promise(resolve => paper.toBlob(resolve, "image/jpeg", job.quality ?? 0.94)),
        signal, 15000, "生成本页 JPEG 超时，请继续截图重试");
      if (!jpeg) throw new Error("无法生成本页截图");
      return { jpeg, width, height, ...inspection };
    } finally {
      paper.width = paper.height = 0;
    }
  }

  async function captureWholePage(number, video, readFrame, signal, report, job) {
    const zoom = document.querySelector("#zoomSel");
    const original = zoom?.value;
    const choices = Array.from(zoom?.options ?? [])
      .filter(option => !option.disabled && /^\d+\s*%$/.test(option.text.trim()) && option.value !== original)
      .sort((a, b) => parseInt(b.text, 10) - parseInt(a.text, 10));
    function select(value) {
      if (!zoom?.isConnected || zoom.value === value) return;
      zoom.value = value;
      zoom.dispatchEvent(new Event("change", { bubbles: true }));
    }
    try {
      for (const option of [undefined, ...choices]) {
        signal.throwIfAborted();
        if (option) select(option.value);
        report(option ? `尝试 ${option.text.trim()} 整页取景` : "检查当前缩放能否显示整页");
        const page = reader.getElementsByClassName("fwr_page_box")[number - 1];
        if (!page) throw new PageLayoutChanged("未找到阅读器页框");
        try {
          const capture = await capturePage(page, video, readFrame, signal, job, 0, report, true);
          // 与常规模式一样复查可疑的空白页及重复页。
          return capture.warning
            ? await capturePage(page, video, readFrame, signal, job, 0, report, true) : capture;
        } catch (error) {
          if (!(error instanceof PageDoesNotFit)) throw error;
        }
      }
      throw new Error("当前窗口和可选缩放都无法显示整页，请扩大浏览器窗口或进一步缩小阅读器");
    } finally {
      select(original);
    }
  }

  async function captureStablePage(number, video, readFrame, signal, report, job) {
    let rechecked = false;
    for (let retry = 0; ; retry++) {
      signal.throwIfAborted();
      try {
        const page = reader.getElementsByClassName("fwr_page_box")[number - 1];
        if (!page) throw new PageLayoutChanged("未找到阅读器页框");
        const capture = await capturePage(page, video, readFrame, signal, job, retry, report);
        if (!capture.warning || rechecked || retry === 3) return capture;
        // 正文可能本来就有留白页或重复页，复查一次后保留并提示。
        rechecked = true;
        report(capture.warning);
        await delay(450);
      } catch (error) {
        const timeout = error instanceof ImageTimeout;
        if (!timeout && !(error instanceof PageLayoutChanged)) throw error;
        if (retry === 3) {
          if (timeout) throw new Error(error.message + "，请检查网络并在阅读器中打开该页后继续");
          if (error instanceof SeamMismatch) throw error;
          throw new Error(error.message + "。请缩小阅读器后重试，或用「整页补截」补拍该页");
        }
        report(error.message + (error instanceof SeamMismatch ? "，将换个拼接位置重截本页" : ""));
        await delay(timeout ? 500 * (retry + 1) : 250);
      }
    }
  }

  async function captureNextPage(number, video, readFrame, signal, display, job, wholePage) {
    if (wholePage) return {
      ...(await captureWholePage(number, video, readFrame, signal, display.note, job)), fitted: true,
    };
    try {
      return await captureStablePage(number, video, readFrame, signal, display.retry, job);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof SeamMismatch)) throw error;
      if (job.autoWhole === false) throw new Error(error.message + "。可用「整页补截」补拍该页");
      try {
        const report = (message) => display.note("拼接失败，自动补截整页。" + message);
        const capture = await captureWholePage(number, video, readFrame, signal, report, job);
        return { ...capture, fitted: true };
      } catch (fallbackError) {
        signal.throwIfAborted();
        throw new Error(`${error.message}。自动整页补截未完成，${fallbackError?.message || "请重试"}`);
      }
    }
  }

  // 每页直接嵌入浏览器生成的 RGB JPEG。交叉引用表记录对象的字节偏移。
  async function buildImagePdf(job, writer) {
    const parts = [];
    const chunks = [];
    const count = job.last - job.first + 1;
    async function flush() {
      const chunk = new Blob(parts);
      parts.length = 0;
      if (writer) await writer.write(chunk);
      else chunks.push(chunk);
    }
    const offsets = [0];
    const encoder = new TextEncoder();
    let length = 0;
    const append = (part) => {
      const bytes = typeof part === "string" ? encoder.encode(part) : part;
      parts.push(bytes);
      length += bytes.size ?? bytes.byteLength;
    };
    const object = (id, ...body) => {
      offsets[id] = length;
      append(`${id} 0 obj\n`);
      body.forEach(append);
      append("\nendobj\n");
    };

    append("%PDF-1.4\n");
    append(new Uint8Array([37, 226, 227, 207, 211, 10]));
    const kids = Array.from({ length: count }, (_, index) => `${3 + 3 * index} 0 R`).join(" ");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Count ${count} /Kids [${kids}] >>`);

    function addPage({ jpeg, width, height, page }) {
      const index = page - job.first;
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
    }
    for await (const block of captureBlocks(job)) {
      block.forEach(addPage);
      await flush();
      status.textContent = `${writer ? "正在写入" : "正在合成"} PDF（${block.at(-1).page - job.first + 1}/${count}）`;
    }

    const xrefStart = length;
    append(`xref\n0 ${offsets.length}\n0000000000 65535 f\r\n`);
    for (const offset of offsets.slice(1)) {
      append(`${String(offset).padStart(10, "0")} 00000 n\r\n`);
    }
    append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
    await flush();
    if (!writer) return new Blob(chunks, { type: "application/pdf" });
  }

  async function exportCompleted(job, fallback = false) {
    if (job.completed !== job.last || controller || (action.disabled && !fallback)) return;
    lockExport(true);
    status.textContent = `正在合成第 ${job.first}–${job.last} 页…`;
    try {
      const blob = await buildImagePdf(job);
      const url = URL.createObjectURL(blob);
      latestPdf = { blob, url, jobId: job.id, filename: filename(job) };
      previewLink.href = url;
      downloadWithFeedback(latestPdf);
      status.textContent += reviewNote(job);
      if (memoryPages) status.textContent += "。仅本标签页暂存，请勿刷新";
    } catch (error) {
      status.textContent = error?.message || "合成失败，请点「下载完整 PDF」重试";
      if (memoryPages) status.textContent += "。仅本标签页暂存，请勿刷新";
    } finally {
      lockExport(false);
      updateResumeButton();
    }
  }

  function reviewNote(job) {
    if (!job.review?.length) return "";
    const { review } = job;
    status.title = "建议核对 " + review.join("、");
    const shown = review.slice(-3).join("、");
    return `。建议核对 ${shown}` + (review.length > 3 ? `（共 ${review.length} 项，悬停查看全部）` : "");
  }

  function clockText(ms) {
    const seconds = Math.floor(ms / 1000);
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }

  function progressDisplay(start, job) {
    const since = performance.now();
    let current = job;
    let retries = 0;
    let reason = "";
    function render() {
      const { completed, first, last, bytes, dimensions } = current;
      const done = completed - first + 1;
      const total = last - first + 1;
      const elapsed = performance.now() - since;
      const average = elapsed / Math.max(1, completed - start + 1);
      const percent = Math.floor(100 * done / total) + "%";
      toolbar.style.setProperty("--done", percent);
      const details = [
        `正在截图第 ${Math.min(last, completed + 1)} 页（${done}/${total} 已完成）${percent}`,
        reason, memoryPages && "仅本标签页暂存，请勿刷新",
        "本批 " + clockText(elapsed),
        completed >= start && `剩余约 ${clockText(average * (last - completed))} · ${(average / 1000).toFixed(1)} 秒/页`,
        dimensions, bytes && `暂存 ${(bytes / 1048576).toFixed(1)} MiB`,
        retries && `本批重试 ${retries} 次`,
      ];
      status.textContent = status.title = details.filter(Boolean).join(" · ");
    }
    toolbar.classList.add("busy");
    render();
    const timer = setInterval(render, 1000);
    return {
      retry(message) { retries++; reason = message + "，正在重试"; render(); },
      note(message) { reason = message; render(); },
      advance(next) { current = next; reason = ""; render(); },
      stop() {
        clearInterval(timer);
        toolbar.classList.remove("busy");
        status.removeAttribute("title");
      },
    };
  }

  async function saveRange(job, wholePage = false) {
    const { first, last, batchSize } = job;
    const startPage = job.completed + 1;
    const batchEnd = wholePage ? startPage : batchSize ? Math.min(last, job.completed + batchSize) : last;
    const hideCursor = job.hideCursor !== false;
    if (last > pages.length) {
      status.textContent = "阅读器页数不足，请刷新后继续";
      return;
    }
    const attempt = new AbortController();
    controller = attempt;
    const oldScroll = reader.scrollTop;
    const scrollSpace = document.createElement("div");
    scrollSpace.style.cssText = "height:100vh;pointer-events:none;visibility:hidden";
    const markers = ["left", "right"].map((side) => {
      const marker = document.createElement("div");
      marker.setAttribute("aria-hidden", "true");
      marker.style.cssText = `position:fixed;top:4px;${side}:4px;width:12px;height:12px;z-index:2147483647;pointer-events:none`;
      return marker;
    });
    const video = document.createElement("video");
    video.muted = true;
    let stream;
    let display;
    let activePage;
    let keepFailurePosition = false;
    let failure = "";
    status.textContent = "请选择此标签页";
    action.textContent = "暂停并暂存";
    updateResumeButton();

    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("请用 Chrome 打开论文阅读器");
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 24 }, displaySurface: "browser",
          ...(hideCursor ? { cursor: { ideal: "never" } } : {}),
        },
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
      // 部分浏览器不采用共享流的光标偏好。截图时也隐藏阅读区自身的光标。
      if (hideCursor) reader.classList.add("fd-screen-pdf-hide-cursor");
      reader.append(scrollSpace);
      document.body.append(...markers);
      video.srcObject = stream;
      await withCaptureDeadline(() => video.play(), attempt.signal, 6500,
        "等待共享视频启动超时，请重新共享当前标签页");
      const readFrame = makeFrameReader(video, markers, attempt.signal);
      await readFrame();

      display = progressDisplay(startPage, job);
      for (let number = startPage; number <= batchEnd; number++) {
        attempt.signal.throwIfAborted();
        activePage = number;
        const { thumb, warning, fitted, ...capture } = await captureNextPage(
          number, video, readFrame, attempt.signal, display, job, wholePage);
        attempt.signal.throwIfAborted();
        const dimensions = `${capture.width}×${capture.height}`;
        const notes = [fitted && `第${number}页整页补截（${dimensions}）`, warning && `第${number}页${warning}`]
          .filter(Boolean);
        const next = {
          ...job, completed: number, thumb, dimensions,
          bytes: job.bytes == null ? undefined : job.bytes + capture.jpeg.size,
          review: notes.length ? [...(job.review || []), ...notes] : job.review,
        };
        await stagePage(next, capture);
        job = next;
        display.advance(job);
      }
    } catch (error) {
      if (error instanceof ProgressChanged) {
        status.textContent = error.message;
        return;
      }
      if (attempt.signal.aborted) failure = "已暂停";
      else if (!stream && error.name === "NotAllowedError") failure = "已取消标签页共享";
      else {
        keepFailurePosition = activePage !== undefined;
        failure = (keepFailurePosition ? `第 ${activePage} 页未完成，` : "") + (error?.message || "截图失败");
      }
    } finally {
      display?.stop();
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      reader.classList.remove("fd-screen-pdf-hide-cursor");
      markers.forEach((marker) => marker.remove());
      scrollSpace.remove();
      if (!keepFailurePosition) reader.scrollTo({ top: oldScroll, behavior: "instant" });
      action.textContent = "截图保存 PDF";
      controller = undefined;
      updateResumeButton();
    }

    if (savedJob?.id !== job.id) {
      status.textContent = `${failure || `第 ${first} 页尚未完成`}。请重新截图`;
    } else if (savedJob.completed === last && !attempt.signal.aborted) {
      if (!job.stream || !window.showSaveFilePicker) return exportCompleted(savedJob);
      status.textContent = "截图完成，点「分段写入 PDF」选择保存位置" + reviewNote(job);
    } else {
      const result = wholePage && job.completed === startPage ? `已整页补截第 ${startPage} 页。` : "";
      status.textContent = (failure ? failure + "。" : result) + `已暂存第 ${first}–${savedJob.completed} 页` + reviewNote(job);
    }
    if (memoryPages && !latestPdf) status.textContent += "。仅本标签页暂存，请勿刷新";
  }
})();
