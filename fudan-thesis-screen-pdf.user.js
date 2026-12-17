// ==UserScript==
// @name         复旦论文阅读器 · 截图保存 PDF
// @namespace    local.fudan.thesis.screen-pdf
// @version      1.3.2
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
    <button type="button" class="save-pdf" hidden>另存 PDF</button>
    <a target="_blank" rel="noopener" hidden>打开 PDF</a>
    <button type="button" class="resume-pdf" hidden>继续上次截图</button>
    <button type="button" class="capture-pdf">截图保存 PDF</button>
  `;
  const dialog = document.createElement("dialog");
  dialog.id = "fd-screen-pdf-form";
  dialog.innerHTML = `
    <form>
      <p>在 Chrome 中共享<strong>此标签页</strong>。中途只暂存，截完所选范围后自动下载一份 PDF。</p>
      <label>起始页 <input name="first" type="number" min="1" required></label>
      <label>结束页 <input name="last" type="number" min="1" required></label>
      <label>每批页数 <input name="batch" type="number" min="1" placeholder="可选"> 留空连续截完</label>
      <label>文件名 <input name="name" type="text" value="复旦学位论文" maxlength="100" required></label>
      <label class="replace-progress" hidden><input name="replace" type="checkbox"> 截完第一页后替换上次的截图进度</label>
      <div class="controls">
        <button type="button" class="cancel">取消</button>
        <button type="submit">选择此标签页</button>
      </div>
    </form>
  `;
  GM_addStyle(`
    #fd-screen-pdf {
      position: fixed; top: 5px; right: 12px; z-index: 2147483600;
      display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 24px);
      font: 13px/1.4 system-ui, sans-serif; color: #123954;
    }
    #fd-screen-pdf span:not(:empty) {
      background: #fff; padding: 4px 8px; border-radius: 5px;
    }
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
  const resumeButton = toolbar.querySelector(".resume-pdf");
  const action = toolbar.querySelector(".capture-pdf");
  const form = dialog.querySelector("form");
  const firstInput = form.elements.namedItem("first");
  const lastInput = form.elements.namedItem("last");
  const replaceInput = form.elements.namedItem("replace");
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

  function readProgress(includePages = false) {
    return new Promise((resolve, reject) => {
      const { db, key, range } = storage;
      const transaction = db.transaction("progress");
      const store = transaction.objectStore("progress");
      const job = store.get([key, 0]);
      const records = includePages && store.getAll(range);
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

  // 正常截图和续截只写新页，整批 JPEG 只在最终合成或切换到内存时读取。
  async function loadCaptures(job) {
    if (memoryPages) return restoreCaptures(job, memoryPages);
    const stored = await readProgress(true);
    if (stored.job?.id !== job.id || stored.job.completed !== job.completed) {
      throw new ProgressChanged("截图进度已变化，请刷新页面");
    }
    return restoreCaptures(job, stored.records);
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
        memoryPages = replacing ? [] : await loadCaptures(savedJob);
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
    savedJob = undefined;
    if (memoryPages) memoryPages = [];
    // 转入内存后，磁盘可能只有前几页，也可能仍是另一个任务。
    if (persistedJob?.id !== job.id) return;
    await changeProgress(persistedJob, (store, key, range) => {
      store.delete(range);
      store.delete([key, 0]);
    });
    persistedJob = undefined;
    memoryPages = undefined;
  }

  function updateResumeButton() {
    previewLink.hidden = saveButton.hidden = !!controller || !latestPdf;
    resumeButton.hidden = !savedJob || !!controller ||
      (savedJob.completed === savedJob.last && latestPdf?.jobId === savedJob.id);
    if (!savedJob) return;
    resumeButton.textContent = savedJob.completed < savedJob.last
      ? `继续上次截图（第 ${savedJob.completed + 1} 页）`
      : "下载完整 PDF";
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
    void exportCompleted(savedJob);
  });

  saveButton.addEventListener("click", async () => {
    const pdf = latestPdf;
    if (!pdf || controller || action.disabled) return;
    if (!window.showSaveFilePicker) {
      downloadWithFeedback(pdf);
      return;
    }
    action.disabled = saveButton.disabled = resumeButton.disabled = true;
    let writer;
    try {
      const file = await window.showSaveFilePicker({
        suggestedName: pdf.filename,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
      writer = await file.createWritable();
      await writer.write(pdf.blob);
      await writer.close();
      status.textContent = `已保存 ${file.name}`;
    } catch (error) {
      if (writer) await writer.abort().catch(() => {});
      if (error.name === "SecurityError" && !writer) {
        downloadWithFeedback(pdf);
      } else {
        status.textContent = error.name === "AbortError"
          ? "已取消另存，PDF 仍可重新保存"
          : "未能写入文件。请再次另存或点「打开 PDF」";
      }
    } finally {
      action.disabled = saveButton.disabled = resumeButton.disabled = false;
    }
  });
  previewLink.addEventListener("click", (event) => event.stopPropagation());

  function downloadWithFeedback(pdf) {
    try {
      requestBrowserDownload(pdf);
      status.textContent = "已请求浏览器下载。也可以点「打开 PDF」查看";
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
    throw new Error("正文未能在阅读器中显示。在线读到该页后可从这一页重试");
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

  async function capturePage(page, video, readFrame, signal) {
    const image = await waitForImage(page, signal);
    const paper = document.createElement("canvas");
    const drawing = paper.getContext("2d", { alpha: false });
    let copied = 0;
    let corrections = 0;

    do {
      const { scale, rect, view } = await readFrame(image);
      if (!image.isConnected || !image.complete || !image.naturalWidth || !rect.width || !rect.height) {
        throw new PageLayoutChanged("正文图片正在重新加载");
      }
      const width = Math.round(rect.width * scale.x);
      const height = Math.round(rect.height * scale.y);
      if (rect.left < view.left - 1 || rect.right > view.right + 1) {
        throw new Error("正文两侧未完整显示。请将阅读器缩放改为「适合宽度」");
      }
      if (!copied) {
        paper.width = width;
        paper.height = height;
      } else if (paper.width !== width || paper.height !== height) {
        throw new PageLayoutChanged(`截图尺寸变化（${paper.width}×${paper.height} → ${width}×${height}）`);
      }
      const left = Math.round(rect.left * scale.x);
      const top = Math.round(rect.top * scale.y);
      // 裁切和可见区使用同一像素边界，避免贴顶时因 ceil/round 相差一行。
      const firstVisible = Math.max(0, Math.round(view.top * scale.y) - top);
      const endVisible = Math.min(height, Math.round(view.bottom * scale.y) - top);
      if (firstVisible > copied || endVisible <= copied) {
        // 图片加载可能移动页框，按实际正文位置重新对齐尚未复制的行。
        if (corrections++ < 2) {
          scrollToImage(image, copied / scale.y - (copied ? 28 : 0));
          await delay(150);
          continue;
        }
        const reason = firstVisible > copied
          ? `滚动越过了正文 ${firstVisible - copied} 像素`
          : `滚动后未显示新内容（已截 ${copied}/${height} 行）`;
        throw new PageLayoutChanged(reason);
      }
      corrections = 0;
      const count = endVisible - copied;
      drawing.drawImage(video, left, top + copied, width, count, 0, copied, width, count);
      copied = endVisible;
      if (copied < height) scrollToImage(image, copied / scale.y - 28);
    } while (copied < paper.height);

    const jpeg = await new Promise((resolve) => paper.toBlob(resolve, "image/jpeg", 0.94));
    if (!jpeg) throw new Error("无法生成本页截图");
    return { jpeg, width: paper.width, height: paper.height };
  }

  async function captureStablePage(number, video, readFrame, signal, progress) {
    for (let retry = 0; ; retry++) {
      try {
        const page = reader.getElementsByClassName("fwr_page_box")[number - 1];
        if (!page) throw new PageLayoutChanged("未找到阅读器页框");
        return await capturePage(page, video, readFrame, signal);
      } catch (error) {
        if (!(error instanceof PageLayoutChanged)) throw error;
        if (retry === 3) throw new Error(`${error.message}，请尝试整页显示后重试`);
        status.textContent = `${progress} · ${error.message}，正在重试`;
        await delay(250);
      }
    }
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

  async function exportCompleted(job) {
    if (job.completed !== job.last || controller || action.disabled) return;
    action.disabled = resumeButton.disabled = true;
    status.textContent = `正在合成第 ${job.first}–${job.last} 页…`;
    try {
      const captures = await loadCaptures(job);
      const blob = buildImagePdf(captures);
      const url = URL.createObjectURL(blob);
      latestPdf = { blob, url, jobId: job.id, filename: `${job.name} - 第${job.first}-${job.last}页.pdf` };
      previewLink.href = url;
      downloadWithFeedback(latestPdf);
      try {
        await clearCompleted(job);
        status.textContent += "。已清除本次暂存，刷新前请确认文件已保存";
      } catch (error) {
        if (!memoryPages && !(error instanceof ProgressChanged)) savedJob = persistedJob;
        status.textContent += error instanceof ProgressChanged
          ? "。缓存已变化，未清理其他进度"
          : "。暂存清理失败，请先保存 PDF";
      }
    } catch (error) {
      status.textContent = error?.message || "合成失败，请点「下载完整 PDF」重试";
      if (memoryPages) status.textContent += "。仅本标签页暂存，请勿刷新";
    } finally {
      action.disabled = resumeButton.disabled = false;
      updateResumeButton();
    }
  }

  async function saveRange(job) {
    const { first, last, batchSize } = job;
    const startPage = job.completed + 1;
    const batchEnd = batchSize ? Math.min(last, job.completed + batchSize) : last;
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
    let failure = "";
    status.textContent = "请选择此标签页";
    action.textContent = "暂停并暂存";
    updateResumeButton();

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
      reader.append(scrollSpace);
      document.body.append(...markers);
      video.srcObject = stream;
      await video.play();
      const readFrame = makeFrameReader(video, markers, attempt.signal);
      await readFrame();

      for (let number = startPage; number <= batchEnd; number++) {
        attempt.signal.throwIfAborted();
        const progress = `正在截图第 ${number} 页（${number - first + 1}/${last - first + 1}）`;
        status.textContent = progress + (memoryPages ? " · 仅本标签页暂存，请勿刷新" : "");
        const capture = await captureStablePage(number, video, readFrame, attempt.signal, progress);
        attempt.signal.throwIfAborted();
        await stagePage({ ...job, completed: number }, capture);
      }
    } catch (error) {
      if (error instanceof ProgressChanged) {
        status.textContent = error.message;
        return;
      }
      if (attempt.signal.aborted) failure = "已暂停";
      else if (!stream && error.name === "NotAllowedError") failure = "已取消标签页共享";
      else failure = error?.message || "截图失败";
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      markers.forEach((marker) => marker.remove());
      scrollSpace.remove();
      reader.scrollTo({ top: oldScroll, behavior: "instant" });
      action.textContent = "截图保存 PDF";
      controller = undefined;
      updateResumeButton();
    }

    if (savedJob?.id !== job.id) {
      status.textContent = `${failure}。第 ${first} 页尚未完成，请重新截图`;
    } else if (savedJob.completed === last && !attempt.signal.aborted) {
      await exportCompleted(savedJob);
      return;
    } else {
      status.textContent = (failure ? failure + "。" : "") + `已暂存第 ${first}–${savedJob.completed} 页`;
    }
    if (memoryPages && !latestPdf) status.textContent += "。仅本标签页暂存，请勿刷新";
  }
})();
