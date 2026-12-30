/* 现场记 — single-screen UI. All image handling stays inside this browser. */
(function () {
  "use strict";

  const metadata = window.FieldNoteMeta;
  const MAX_FILE_BYTES = 30 * 1024 * 1024;
  const DEFAULT_NOTE = "水印和记录在本机生成 · 不上传服务器";
  const NOTE_WITHOUT_WATERMARK = "信息写入原图元数据 · 不上传服务器";
  const WATERMARK_MAX_PIXELS = 24000000;
  const WATERMARK_JPEG_QUALITY = 0.92;
  const WATERMARK_FONT = 'ui-sans-serif, system-ui, -apple-system, "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const MIME_TYPES = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  const EXTENSIONS = { jpeg: "jpg", png: "png", webp: "webp" };

  const FIELD_META = {
    location: {
      label: "地点",
      emptyText: "选择地点",
      inputLabel: "地点内容（可编辑）",
      maxLength: 40,
      placeholder: "例如：3栋2单元右侧电梯口",
      requiredMessage: "请先选择地点。",
      options: ["99 - 左电梯", "99 - 右电梯", "99 - 楼道", "地面道路", "公共区域", "小区前门", "小区后门", "小区围墙"]
    },
    description: {
      label: "问题描述",
      emptyText: "选择问题描述",
      inputLabel: "问题描述内容（可编辑）",
      maxLength: 80,
      placeholder: "例如：按钮有明显污渍，已持续一周",
      requiredMessage: "请先选择问题描述。",
      options: ["电梯控制面板很脏", "地面很脏、有垃圾", "玻璃碎裂没有更换、围挡、提示", "墙面损坏没有维修、围挡、提示", "地面损坏没有维修", "公共设备损坏没有维修", "无人值守", "值守缺人", "消防问题", "门禁故障"]
    }
  };
  const FIELD_KINDS = ["location", "description"];

  const state = {
    photo: null,
    fields: { location: "", description: "" },
    loadingPhoto: false,
    saving: false,
    watermark: true
  };

  const $ = function (id) { return document.getElementById(id); };
  const els = {
    photoFrame: $("photoFrame"),
    photoEmpty: $("photoEmpty"),
    photoPreview: $("photoPreview"),
    readBadge: $("readBadge"),
    photoActions: $("photoActions"),
    cameraTrigger: $("cameraTrigger"),
    galleryTrigger: $("galleryTrigger"),
    cameraInput: $("cameraInput"),
    galleryInput: $("galleryInput"),
    photoInfo: $("photoInfo"),
    photoError: $("photoError"),
    locationTrigger: $("locationTrigger"),
    locationValue: $("locationValue"),
    locationError: $("locationError"),
    descriptionTrigger: $("descriptionTrigger"),
    descriptionValue: $("descriptionValue"),
    descriptionError: $("descriptionError"),
    saveButton: $("saveButton"),
    saveLabel: $("saveLabel"),
    saveError: $("saveError"),
    note: $("note"),
    noteText: $("noteText"),
    noteIcon: $("noteIcon"),
    fieldDialog: $("fieldDialog"),
    fieldForm: $("fieldForm"),
    sheetTitle: $("sheetTitle"),
    sheetDescription: $("sheetDescription"),
    sheetClose: $("sheetClose"),
    optionLegend: $("optionLegend"),
    sheetOptions: $("sheetOptions"),
    fieldInputLabel: $("fieldInputLabel"),
    editState: $("editState"),
    fieldInput: $("fieldInput"),
    editHelp: $("editHelp"),
    editCount: $("editCount"),
    fieldError: $("fieldError"),
    sheetCancel: $("sheetCancel"),
    sheetApply: $("sheetApply"),
    watermarkToggle: $("watermarkToggle"),
    watermarkState: $("watermarkState"),
    liveRegion: $("liveRegion")
  };

  let dialogKind = null;
  let dialogOpener = null;
  let announcementTimer = 0;

  function announce(message) {
    window.clearTimeout(announcementTimer);
    els.liveRegion.textContent = "";
    announcementTimer = window.setTimeout(function () { els.liveRegion.textContent = message; }, 30);
  }

  /* ---------- Note under the save button ---------- */

  function setNote(message, tone) {
    els.noteText.textContent = message;
    els.note.classList.toggle("is-success", tone === "success");
    els.note.classList.toggle("is-error", tone === "error");
    els.noteIcon.setAttribute("href", tone === "success" ? "#i-check" : tone === "error" ? "#i-close" : "#i-lock");
  }

  function resetNote() { setNote(state.watermark ? DEFAULT_NOTE : NOTE_WITHOUT_WATERMARK, ""); }

  /* ---------- Field cards and their inline errors ---------- */

  function fieldTrigger(kind) { return kind === "location" ? els.locationTrigger : els.descriptionTrigger; }
  function fieldValueNode(kind) { return kind === "location" ? els.locationValue : els.descriptionValue; }
  function fieldErrorNode(kind) { return kind === "location" ? els.locationError : els.descriptionError; }

  function updateFieldUI(kind) {
    const value = state.fields[kind];
    const node = fieldValueNode(kind);
    const trigger = fieldTrigger(kind);
    if (value) {
      node.textContent = value;
      trigger.classList.remove("is-empty");
      trigger.removeAttribute("title");
    } else {
      node.textContent = FIELD_META[kind].emptyText;
      trigger.classList.add("is-empty");
      trigger.removeAttribute("title");
    }
  }

  function setFieldError(kind, message) {
    const error = fieldErrorNode(kind);
    const trigger = fieldTrigger(kind);
    if (message) {
      error.textContent = message;
      error.hidden = false;
      trigger.setAttribute("aria-invalid", "true");
    } else {
      error.textContent = "";
      error.hidden = true;
      trigger.removeAttribute("aria-invalid");
    }
  }

  /* ---------- The editable option sheet ---------- */

  function clearSheetError() {
    els.fieldError.textContent = "";
    els.fieldError.hidden = true;
    els.fieldInput.removeAttribute("aria-invalid");
  }

  function showSheetError(message) {
    els.fieldError.textContent = message;
    els.fieldError.hidden = false;
    els.fieldInput.setAttribute("aria-invalid", "true");
  }

  function syncDialogState() {
    if (!dialogKind) return;
    const meta = FIELD_META[dialogKind];
    const value = els.fieldInput.value;
    els.editCount.textContent = value.length + " / " + meta.maxLength;
    els.editState.hidden = !(value.trim().length > 0 && !meta.options.includes(value));
    const radios = els.sheetOptions.querySelectorAll(".option-input");
    for (const radio of radios) radio.checked = radio.value === value;
  }

  function renderOptions(kind) {
    const meta = FIELD_META[kind];
    els.sheetOptions.replaceChildren();
    els.optionLegend.textContent = meta.label + "快速选项";
    const fragment = document.createDocumentFragment();
    meta.options.forEach(function (option, index) {
      const label = document.createElement("label");
      label.className = "option";
      label.htmlFor = "field-option-" + index;

      const input = document.createElement("input");
      input.type = "radio";
      input.name = "field-option";
      input.id = "field-option-" + index;
      input.value = option;
      input.className = "option-input";
      input.addEventListener("change", function () {
        if (!input.checked) return;
        els.fieldInput.value = option;
        clearSheetError();
        syncDialogState();
      });

      const mark = document.createElement("span");
      mark.className = "option-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.innerHTML = '<svg aria-hidden="true"><use href="#i-check"/></svg>';

      const text = document.createElement("span");
      text.className = "option-text";
      text.textContent = option;

      label.append(input, mark, text);
      fragment.append(label);
    });
    els.sheetOptions.append(fragment);
  }

  function openFieldDialog(kind) {
    if (!FIELD_META[kind] || els.fieldDialog.open) return;
    dialogKind = kind;
    dialogOpener = fieldTrigger(kind);
    const meta = FIELD_META[kind];

    els.sheetTitle.textContent = meta.label;
    els.sheetDescription.textContent = "点选一项，或直接在下方修改文字。";
    els.fieldInputLabel.textContent = meta.inputLabel;
    els.fieldInput.maxLength = meta.maxLength;
    els.fieldInput.rows = 2;
    els.fieldInput.placeholder = meta.placeholder;
    els.fieldInput.value = state.fields[kind];
    els.editHelp.textContent = "最多 " + meta.maxLength + " 字";
    clearSheetError();
    renderOptions(kind);
    syncDialogState();
    els.sheetOptions.scrollTop = 0;

    els.fieldDialog.showModal();
    document.documentElement.classList.add("is-sheet-open");

    if (state.fields[kind].trim()) {
      const checked = els.sheetOptions.querySelector(".option-input:checked");
      if (checked) {
        checked.focus();
      } else {
        els.fieldInput.focus();
        const end = els.fieldInput.value.length;
        els.fieldInput.setSelectionRange(end, end);
      }
    } else {
      const first = els.sheetOptions.querySelector(".option-input");
      if (first) first.focus(); else els.fieldInput.focus();
    }
  }

  function closeFieldDialog() {
    if (els.fieldDialog.open) els.fieldDialog.close();
  }

  function applyFieldDialog() {
    if (!dialogKind) return;
    const kind = dialogKind;
    const meta = FIELD_META[kind];
    const text = els.fieldInput.value.trim();
    if (!text) {
      showSheetError(meta.requiredMessage);
      els.fieldInput.focus();
      return;
    }
    state.fields[kind] = text;
    updateFieldUI(kind);
    setFieldError(kind, "");
    resetNote();
    closeFieldDialog();
    announce(meta.label + "已更新：" + text);
  }

  function onDialogClosed() {
    document.documentElement.classList.remove("is-sheet-open");
    dialogKind = null;
    clearSheetError();
    const opener = dialogOpener;
    dialogOpener = null;
    if (opener && typeof opener.focus === "function") opener.focus({ preventScroll: true });
  }

  /* ---------- Photo validation and preview ---------- */

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    const kb = bytes / 1024;
    if (kb < 1024) return Math.round(kb) + " KB";
    return (kb / 1024).toFixed(1) + " MB";
  }

  function showPhotoError(message) {
    if (message) {
      els.photoError.textContent = message;
      els.photoError.hidden = false;
      els.photoFrame.classList.add("has-error");
      els.photoFrame.closest(".photo-card").classList.add("has-error");
    } else {
      els.photoError.textContent = "";
      els.photoError.hidden = true;
      els.photoFrame.classList.remove("has-error");
      const card = els.photoFrame.closest(".photo-card");
      if (card) card.classList.remove("has-error");
    }
  }

  function clearPhotoError() { showPhotoError(""); }

  function clearSaveError() {
    els.saveError.textContent = "";
    els.saveError.hidden = true;
  }

  function updateBusyUI() {
    const busy = state.loadingPhoto || state.saving;
    els.cameraTrigger.disabled = busy;
    els.galleryTrigger.disabled = busy;
    els.saveButton.disabled = busy;
    els.watermarkToggle.disabled = busy;
    FIELD_KINDS.forEach(function (kind) { fieldTrigger(kind).disabled = busy; });
    if (state.loadingPhoto) els.photoFrame.setAttribute("aria-busy", "true");
    else els.photoFrame.removeAttribute("aria-busy");
    if (state.saving) els.saveButton.setAttribute("aria-busy", "true");
    else els.saveButton.removeAttribute("aria-busy");
  }

  function probeImage(url) {
    return new Promise(function (resolve, reject) {
      const image = new Image();
      image.onload = function () {
        if (image.naturalWidth > 0 && image.naturalHeight > 0) {
          resolve({ width: image.naturalWidth, height: image.naturalHeight });
        } else {
          reject(new Error("Image has no dimensions"));
        }
      };
      image.onerror = function () { reject(new Error("Image could not be decoded")); };
      image.src = url;
    });
  }

  function fillFieldsFromRecord(data) {
    let hasValue = false;
    for (const kind of FIELD_KINDS) {
      const meta = FIELD_META[kind];
      const value = typeof data[kind] === "string" ? data[kind].trim().slice(0, meta.maxLength) : "";
      state.fields[kind] = value;
      updateFieldUI(kind);
      setFieldError(kind, "");
      if (value) hasValue = true;
    }
    if (hasValue) {
      resetNote();
      announce("已读取照片里的记录，地点和问题描述已填入，可修改后保存。");
    }
  }

  function commitPhoto(photo, record) {
    if (state.photo) URL.revokeObjectURL(state.photo.objectUrl);
    state.photo = photo;
    els.photoPreview.src = photo.objectUrl;
    els.photoPreview.hidden = false;
    els.photoEmpty.hidden = true;
    els.photoFrame.classList.remove("is-empty");
    els.photoPreview.alt = "现场照片预览：" + (photo.file.name || "照片") + "，" + photo.width + " × " + photo.height + " 像素";
    const hasRecord = record && record.status === "ok";
    els.readBadge.hidden = !hasRecord;
    if (hasRecord) fillFieldsFromRecord(record.data);
    clearPhotoError();
    clearSaveError();
    resetNote();
    els.photoInfo.textContent = photo.width + " × " + photo.height + " px · " + formatBytes(photo.file.size) + (record && record.status === "invalid" ? " · 图片中的记录无法读取" : "");
  }

  async function handlePhotoFile(file) {
    if (!file || state.loadingPhoto) return;
    state.loadingPhoto = true;
    updateBusyUI();
    const previousInfo = els.photoInfo.textContent;
    els.photoInfo.textContent = "正在读取照片…";
    let pendingUrl = null;
    let committed = false;
    try {
      if (file.size > MAX_FILE_BYTES) {
        showPhotoError("照片大小超过 30 MB，请选择小一点的照片。");
        return;
      }
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const format = metadata.detectFormat(head);
      if (!format) {
        showPhotoError("暂不支持这个图片格式，请选择 JPG、PNG 或 WebP 照片。");
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      pendingUrl = URL.createObjectURL(file);
      let dimensions;
      try {
        dimensions = await probeImage(pendingUrl);
      } catch (_) {
        URL.revokeObjectURL(pendingUrl);
        pendingUrl = null;
        showPhotoError("这张图片无法读取，请换一张有效的照片。");
        return;
      }
      const record = metadata.read(bytes, format);
      const photo = { file: file, bytes: bytes, format: format, width: dimensions.width, height: dimensions.height, objectUrl: pendingUrl };
      pendingUrl = null;
      commitPhoto(photo, record);
      committed = true;
    } catch (error) {
      console.error(error);
      showPhotoError("读取照片时遇到问题，请重试或换一张照片。");
    } finally {
      if (!committed && pendingUrl) URL.revokeObjectURL(pendingUrl);
      if (!committed) els.photoInfo.textContent = previousInfo;
      state.loadingPhoto = false;
      updateBusyUI();
    }
  }

  /* ---------- Validation and download ---------- */

  function validateForSave() {
    let firstInvalid = null;
    if (!state.photo) {
      showPhotoError("请先拍照或上传一张现场照片。");
      firstInvalid = els.cameraTrigger;
    } else {
      clearPhotoError();
    }
    for (const kind of FIELD_KINDS) {
      if (!state.fields[kind]) {
        setFieldError(kind, FIELD_META[kind].requiredMessage);
        if (!firstInvalid) firstInvalid = fieldTrigger(kind);
      } else {
        setFieldError(kind, "");
      }
    }
    if (firstInvalid) {
      resetNote();
      firstInvalid.focus();
      announce("请补全必填信息后再保存。");
      return false;
    }
    clearSaveError();
    return true;
  }

  function pad2(value) { return String(value).padStart(2, "0"); }
  function buildDownloadName(format, when) {
    const now = when || new Date();
    const stamp = now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()) + "_" + pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds());
    return "现场记录_" + stamp + "." + EXTENSIONS[format];
  }

  /* ---------- Visible footer watermark (added below the untouched photo area) ---------- */

  function watermarkTime(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate())
      + " " + pad2(date.getHours()) + ":" + pad2(date.getMinutes()) + ":" + pad2(date.getSeconds());
  }

  function wrapWatermarkText(ctx, text, maxWidth) {
    const lines = [];
    String(text).replace(/\r\n?/g, "\n").split("\n").forEach(function (paragraph) {
      const chars = Array.from(paragraph.trim());
      if (!chars.length) {
        if (lines.length) lines.push("");
        return;
      }
      let line = "";
      for (const ch of chars) {
        if (line && ctx.measureText(line + ch).width > maxWidth) {
          lines.push(line);
          line = ch === " " ? "" : ch;
        } else {
          line += ch;
        }
      }
      if (line) lines.push(line);
    });
    if (!lines.length) lines.push("");
    return lines;
  }

  function planWatermark(width, fields, date) {
    const unit = width / 1080;
    const r = function (n) { return Math.max(1, Math.round(n * unit)); };
    const m = {
      pad: Math.max(12, r(52)), top: Math.max(8, r(42)), bottom: Math.max(8, r(46)),
      stripe: Math.max(2, r(6)), brandFont: Math.max(12, r(40)), timeFont: Math.max(10, r(29)),
      labelFont: Math.max(10, r(25)), textFont: Math.max(12, r(31)),
      lineHeight: Math.max(16, Math.round(Math.max(12, r(31)) * 1.48)),
      headingGap: Math.max(6, r(20)), labelGap: Math.max(4, r(18)), itemGap: Math.max(4, r(16))
    };
    m.headerHeight = Math.round(m.brandFont * 1.25);
    m.divider = Math.max(1, r(2));
    let ctx = null;
    try { ctx = document.createElement("canvas").getContext("2d"); } catch (_) { ctx = null; }
    if (!ctx) throw new Error("Canvas is not available");
    ctx.textBaseline = "middle";
    ctx.font = "700 " + m.labelFont + "px " + WATERMARK_FONT;
    m.labelWidth = Math.ceil(Math.max(ctx.measureText("地点").width, ctx.measureText("问题").width));
    const textWidth = Math.max(1, width - m.pad * 2 - m.labelWidth - m.labelGap);
    ctx.font = "500 " + m.textFont + "px " + WATERMARK_FONT;
    const items = [
      { label: "地点", lines: wrapWatermarkText(ctx, fields.location, textWidth) },
      { label: "问题", lines: wrapWatermarkText(ctx, fields.description, textWidth) }
    ];
    let y = m.stripe + m.top;
    const headerY = y + m.headerHeight / 2;
    y += m.headerHeight + m.headingGap;
    const dividerY = y;
    y += m.divider + m.headingGap;
    items.forEach(function (item, index) {
      item.y = y;
      y += item.lines.length * m.lineHeight;
      if (index < items.length - 1) y += m.itemGap;
    });
    return { m: m, headerY: headerY, dividerY: dividerY, items: items, bandHeight: Math.ceil(y + m.bottom), time: watermarkTime(date) };
  }

  function paintWatermark(ctx, width, layout) {
    const m = layout.m;
    ctx.fillStyle = "#0f2a23";
    ctx.fillRect(0, 0, width, layout.bandHeight);
    ctx.fillStyle = "#f08a5c";
    ctx.fillRect(0, 0, width, m.stripe);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = "700 " + m.brandFont + "px " + WATERMARK_FONT;
    ctx.fillText("现场记", m.pad, layout.headerY);
    ctx.font = "600 " + m.timeFont + "px " + WATERMARK_FONT;
    ctx.fillStyle = "#fffdf8";
    ctx.textAlign = "right";
    ctx.fillText(layout.time, width - m.pad, layout.headerY);
    ctx.fillStyle = "rgba(255, 253, 248, 0.24)";
    ctx.fillRect(m.pad, layout.dividerY, width - m.pad * 2, m.divider);
    ctx.textAlign = "left";
    ctx.fillStyle = "#f08a5c";
    ctx.font = "700 " + m.labelFont + "px " + WATERMARK_FONT;
    layout.items.forEach(function (item) {
      ctx.fillText(item.label, m.pad, item.y + m.lineHeight / 2);
    });
    ctx.fillStyle = "#fffdf8";
    ctx.font = "500 " + m.textFont + "px " + WATERMARK_FONT;
    layout.items.forEach(function (item) {
      item.lines.forEach(function (line, index) {
        ctx.fillText(line, m.pad + m.labelWidth + m.labelGap, item.y + m.lineHeight / 2 + index * m.lineHeight);
      });
    });
  }

  async function renderWatermarkedPhoto(photo, fields, savedAt) {
    const layout = planWatermark(photo.width, fields, savedAt);
    const canvas = document.createElement("canvas");
    canvas.width = photo.width;
    canvas.height = photo.height + layout.bandHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available");
    // Watermarked photos are encoded as JPEG (not lossless PNG): a phone JPEG can grow
    // by several megabytes when its decoded pixels are stored losslessly. Fill first so
    // transparent source images composite onto the same warm paper color.
    ctx.fillStyle = "#fffdf8";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(els.photoPreview, 0, 0, photo.width, photo.height);
    ctx.save();
    ctx.translate(0, photo.height);
    paintWatermark(ctx, photo.width, layout);
    ctx.restore();
    const blob = await new Promise(function (resolve, reject) {
      canvas.toBlob(function (result) {
        if (result && result.type === "image/jpeg") resolve(result);
        else reject(new Error("JPEG export failed"));
      }, "image/jpeg", WATERMARK_JPEG_QUALITY);
    });
    return { blob: blob, height: canvas.height };
  }

  function showSaveError(message) {
    els.saveError.textContent = message;
    els.saveError.hidden = false;
  }

  async function handleSave() {
    if (state.loadingPhoto || state.saving) return;
    clearSaveError();
    if (!validateForSave()) return;
    const savedAt = new Date();
    const fields = { location: state.fields.location, description: state.fields.description };
    const useWatermark = state.watermark;
    if (useWatermark && state.photo.width * state.photo.height > WATERMARK_MAX_PIXELS) {
      showSaveError("这张照片超过 2400 万像素，加水印可能耗尽手机内存。请关闭「现场水印」，改用原图保存。");
      announce("照片像素过多，请关闭现场水印后保存原图。");
      return;
    }
    state.saving = true;
    els.saveLabel.textContent = useWatermark ? "正在生成水印…" : "正在生成…";
    updateBusyUI();
    try {
      let output;
      let outputFormat;
      if (useWatermark) {
        const marked = await renderWatermarkedPhoto(state.photo, fields, savedAt);
        const bytes = new Uint8Array(await marked.blob.arrayBuffer());
        outputFormat = "jpeg";
        output = metadata.embed(bytes, outputFormat, { location: fields.location, description: fields.description, savedAt: savedAt });
      } else {
        outputFormat = state.photo.format;
        output = metadata.embed(state.photo.bytes, outputFormat, { location: fields.location, description: fields.description, savedAt: savedAt });
      }
      const check = metadata.read(output, outputFormat);
      if (check.status !== "ok" || check.data.location !== fields.location || check.data.description !== fields.description) {
        throw new Error("Saved record did not verify");
      }
      const blob = new Blob([output], { type: MIME_TYPES[outputFormat] });
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = buildDownloadName(outputFormat, savedAt);
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(function () { URL.revokeObjectURL(downloadUrl); }, 30000);
      setNote(useWatermark ? "已生成带水印的新照片并开始下载，原图保持不变" : "已生成新照片并开始下载，原图保持不变", "success");
    } catch (error) {
      console.error(error);
      resetNote();
      const message = useWatermark ? "生成带水印照片时遇到问题。请重试，或关闭「现场水印」后保存原图（原照片没有被改动）。" : "生成新照片时遇到问题，请重试。原照片没有被改动。";
      showSaveError(message);
      announce(message);
    } finally {
      state.saving = false;
      els.saveLabel.textContent = state.watermark ? "保存带水印的照片" : "保存原图（仅写入信息）";
      updateBusyUI();
    }
  }

  /* ---------- Events ---------- */

  function bindEvents() {
    els.cameraTrigger.addEventListener("click", function () { els.cameraInput.click(); });
    els.galleryTrigger.addEventListener("click", function () { els.galleryInput.click(); });

    [els.cameraInput, els.galleryInput].forEach(function (input) {
      input.addEventListener("change", function () {
        const file = input.files && input.files[0];
        input.value = "";
        if (file) handlePhotoFile(file);
      });
    });

    FIELD_KINDS.forEach(function (kind) {
      fieldTrigger(kind).addEventListener("click", function () { openFieldDialog(kind); });
    });

    els.fieldInput.addEventListener("input", function () {
      clearSheetError();
      syncDialogState();
    });

    els.sheetApply.addEventListener("click", applyFieldDialog);
    els.sheetCancel.addEventListener("click", closeFieldDialog);
    els.sheetClose.addEventListener("click", closeFieldDialog);
    els.fieldForm.addEventListener("submit", function (event) { event.preventDefault(); applyFieldDialog(); });
    els.fieldDialog.addEventListener("click", function (event) {
      if (event.target === els.fieldDialog) closeFieldDialog();
    });
    els.fieldDialog.addEventListener("close", onDialogClosed);
    els.fieldDialog.addEventListener("cancel", function () { clearSheetError(); });
    els.fieldInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        applyFieldDialog();
      }
    });

    els.saveButton.addEventListener("click", handleSave);
    els.watermarkToggle.addEventListener("change", function () {
      state.watermark = els.watermarkToggle.checked;
      clearSaveError();
      updateWatermarkUI();
      resetNote();
      announce(state.watermark ? "已开启现场水印，保存时附在照片底部。" : "已关闭现场水印，将无损保存原图并写入信息。");
    });

    window.addEventListener("pagehide", function (event) {
      if (!event.persisted && state.photo) URL.revokeObjectURL(state.photo.objectUrl);
    });
  }

  function init() {
    updateFieldUI("location");
    updateFieldUI("description");
    updateWatermarkUI();
    resetNote();
    updateBusyUI();
    bindEvents();
  }

  function updateWatermarkUI() {
    els.watermarkToggle.checked = state.watermark;
    els.watermarkState.textContent = state.watermark ? "已开启" : "已关闭";
    if (!state.saving && !state.loadingPhoto) {
      els.saveLabel.textContent = state.watermark ? "保存带水印的照片" : "保存原图（仅写入信息）";
    }
  }

  init();
})();
