/* 现场记 — photo-first batch UI. All image handling stays inside this browser. */
(function () {
  "use strict";

  const metadata = window.FieldNoteMeta;
  const MAX_FILE_BYTES = 30 * 1024 * 1024;
  const WATERMARK_MAX_PIXELS = 24000000;
  const WATERMARK_JPEG_QUALITY = 0.92;
  const WATERMARK_FONT = 'ui-sans-serif, system-ui, -apple-system, "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  const MIME_TYPES = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  const EXTENSIONS = { jpeg: "jpg", png: "png", webp: "webp" };
  const DEFAULT_PHOTO_INFO = "支持 JPG、PNG、WebP · 每张最大 30 MB";

  const FIELD_META = {
    location: {
      label: "地点",
      shortLabel: "地点",
      emptyText: "选择地点",
      inputLabel: "地点内容",
      maxLength: 40,
      placeholder: "例如：3栋2单元右侧电梯口",
      requiredMessage: "请先选择地点。",
      options: ["99 - 左电梯", "99 - 右电梯", "99 - 楼道", "地面道路", "公共区域", "小区前门", "小区后门", "小区围墙"]
    },
    description: {
      label: "问题描述",
      shortLabel: "问题",
      emptyText: "选择问题描述",
      inputLabel: "问题描述内容",
      maxLength: 80,
      placeholder: "例如：按钮有明显污渍，已持续一周",
      requiredMessage: "请先选择问题描述。",
      options: ["电梯控制面板很脏", "地面很脏、有垃圾", "玻璃碎裂没有更换、围挡、提示", "墙面损坏没有维修、围挡、提示", "地面损坏没有维修", "公共设备损坏没有维修", "无人值守", "值守缺人", "消防问题", "门禁故障"]
    }
  };
  const FIELD_KINDS = ["location", "description"];

  const state = {
    photos: [],
    batchFields: { location: "", description: "" },
    view: "capture",
    loadingPhoto: false,
    saving: false,
    watermark: true
  };

  const $ = function (id) { return document.getElementById(id); };
  const els = {
    captureView: $("captureView"), captureTitle: $("captureTitle"), detailsView: $("detailsView"),
    detailsTitle: $("detailsTitle"), photoCard: $("photoCard"),
    flowCapture: $("flowCapture"), flowDetails: $("flowDetails"),
    photoEmpty: $("photoEmpty"), shotTray: $("shotTray"), photoCount: $("photoCount"), shotGrid: $("shotGrid"),
    photoActions: $("photoActions"), cameraTrigger: $("cameraTrigger"), cameraLabel: $("cameraLabel"),
    galleryTrigger: $("galleryTrigger"), cameraInput: $("cameraInput"), galleryInput: $("galleryInput"),
    photoInfo: $("photoInfo"), photoError: $("photoError"), goDetails: $("goDetails"), goDetailsLabel: $("goDetailsLabel"), goDetailsCount: $("goDetailsCount"),
    backToCapture: $("backToCapture"), detailsCount: $("detailsCount"), photoList: $("photoList"),
    locationTrigger: $("locationTrigger"), locationValue: $("locationValue"), locationError: $("locationError"),
    descriptionTrigger: $("descriptionTrigger"), descriptionValue: $("descriptionValue"), descriptionError: $("descriptionError"),
    saveButton: $("saveButton"), saveLabel: $("saveLabel"), saveMode: $("saveMode"), saveError: $("saveError"),
    note: $("note"), noteText: $("noteText"), noteIcon: $("noteIcon"),
    watermarkToggle: $("watermarkToggle"), watermarkState: $("watermarkState"),
    fieldDialog: $("fieldDialog"), fieldForm: $("fieldForm"), sheetTitle: $("sheetTitle"), sheetDescription: $("sheetDescription"),
    sheetClose: $("sheetClose"), optionLegend: $("optionLegend"), sheetOptions: $("sheetOptions"),
    fieldInputLabel: $("fieldInputLabel"), editState: $("editState"), fieldInput: $("fieldInput"),
    editCount: $("editCount"), fieldError: $("fieldError"),
    useBatchButton: $("useBatchButton"), sheetCancel: $("sheetCancel"), sheetApply: $("sheetApply"),
    exportDialog: $("exportDialog"), exportTitle: $("exportTitle"), exportClose: $("exportClose"),
    exportHint: $("exportHint"), exportError: $("exportError"), shareButton: $("shareButton"),
    shareLabel: $("shareLabel"), exportFallback: $("exportFallback"), exportCount: $("exportCount"),
    exportList: $("exportList"),
    liveRegion: $("liveRegion")
  };

  let nextPhotoId = 1;
  let dialogContext = null;
  let dialogOpener = null;
  let announcementTimer = 0;
  let exportSession = null;

  function announce(message) {
    window.clearTimeout(announcementTimer);
    els.liveRegion.textContent = "";
    announcementTimer = window.setTimeout(function () { els.liveRegion.textContent = message; }, 30);
  }

  function pad2(value) { return String(value).padStart(2, "0"); }
  function findPhoto(id) { return state.photos.find(function (photo) { return photo.id === id; }) || null; }

  function fieldTrigger(kind) { return kind === "location" ? els.locationTrigger : els.descriptionTrigger; }
  function fieldValueNode(kind) { return kind === "location" ? els.locationValue : els.descriptionValue; }
  function fieldErrorNode(kind) { return kind === "location" ? els.locationError : els.descriptionError; }

  function getPhotoField(photo, kind) {
    return photo.custom[kind] ? photo.fields[kind] : state.batchFields[kind];
  }
  function getPhotoFields(photo) {
    return { location: getPhotoField(photo, "location"), description: getPhotoField(photo, "description") };
  }
  function photoIsComplete(photo) {
    return !!(getPhotoField(photo, "location") && getPhotoField(photo, "description"));
  }

  /* ---------- Note and inline errors ---------- */

  function setNote(message, tone) {
    els.noteText.textContent = message;
    els.note.hidden = !message;
    els.note.classList.toggle("is-success", tone === "success");
    els.note.classList.toggle("is-error", tone === "error");
    els.noteIcon.setAttribute("href", tone === "success" ? "#i-check" : tone === "error" ? "#i-close" : "#i-lock");
  }
  function resetNote() { setNote("", ""); }

  function clearSaveError() {
    els.saveError.textContent = "";
    els.saveError.hidden = true;
  }
  function showSaveError(message) {
    els.saveError.textContent = message;
    els.saveError.hidden = false;
  }

  function showPhotoError(message) {
    if (message) {
      els.photoError.textContent = message;
      els.photoError.hidden = false;
      els.photoCard.classList.add("has-error");
    } else {
      els.photoError.textContent = "";
      els.photoError.hidden = true;
      els.photoCard.classList.remove("has-error");
    }
  }
  function clearPhotoError() { showPhotoError(""); }

  /* ---------- Batch fields (used by every photo that has not overridden that field) ---------- */

  function updateFieldUI(kind) {
    const value = state.batchFields[kind];
    fieldValueNode(kind).textContent = value || FIELD_META[kind].emptyText;
    fieldTrigger(kind).classList.toggle("is-empty", !value);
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

  function clearFieldErrors() {
    FIELD_KINDS.forEach(function (kind) { setFieldError(kind, ""); });
    els.photoList.querySelectorAll(".photo-field").forEach(function (button) {
      button.removeAttribute("aria-invalid");
      button.classList.remove("is-invalid");
    });
  }

  /* ---------- The editable option sheet ---------- */

  function sheetKind() { return dialogContext ? dialogContext.kind : null; }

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
    const kind = sheetKind();
    if (!kind) return;
    const meta = FIELD_META[kind];
    const value = els.fieldInput.value;
    els.editCount.textContent = value.length + " / " + meta.maxLength;
    els.editState.hidden = !(value.trim().length > 0 && meta.options.indexOf(value) === -1);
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

  function findFieldControl(context) {
    if (!context) return null;
    if (context.target.type === "batch") return fieldTrigger(context.kind);
    return els.photoList.querySelector('.photo-field[data-photo-id="' + context.target.photoId + '"][data-kind="' + context.kind + '"]');
  }

  function openFieldDialog(kind, target) {
    if (!FIELD_META[kind] || els.fieldDialog.open) return;
    let photo = null;
    let photoIndex = -1;
    if (target.type === "photo") {
      photo = findPhoto(target.photoId);
      if (!photo) return;
      photoIndex = state.photos.indexOf(photo);
    }
    dialogContext = { kind: kind, target: target };
    dialogOpener = findFieldControl(dialogContext);
    const meta = FIELD_META[kind];
    const currentValue = target.type === "batch" ? state.batchFields[kind] : getPhotoField(photo, kind);

    if (target.type === "batch") {
      els.sheetTitle.textContent = "整批" + meta.label;
      els.sheetDescription.textContent = "整批";
      els.sheetDescription.className = "sheet-description is-batch";
    } else {
      els.sheetTitle.textContent = "第 " + (photoIndex + 1) + " 张 · " + meta.label;
      els.sheetDescription.textContent = "仅本张";
      els.sheetDescription.className = "sheet-description is-photo";
    }

    const batchValue = target.type === "photo" ? state.batchFields[kind] : "";
    const canUseBatch = target.type === "photo" && !!(batchValue && photo.custom[kind]);
    els.useBatchButton.hidden = !canUseBatch;
    if (canUseBatch) {
      els.useBatchButton.textContent = "改用整批信息：" + batchValue;
      els.useBatchButton.setAttribute("aria-label", "改用整批" + meta.label + "：" + batchValue);
    } else {
      els.useBatchButton.removeAttribute("aria-label");
      els.useBatchButton.textContent = "改用整批信息";
    }

    els.fieldInputLabel.textContent = meta.inputLabel;
    els.fieldInput.maxLength = meta.maxLength;
    els.fieldInput.rows = 2;
    els.fieldInput.placeholder = meta.placeholder;
    els.fieldInput.value = currentValue;
    clearSheetError();
    renderOptions(kind);
    syncDialogState();
    els.sheetOptions.scrollTop = 0;

    els.fieldDialog.showModal();
    document.documentElement.classList.add("is-sheet-open");

    if (currentValue.trim()) {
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

  function finishFieldChange() {
    clearFieldErrors();
    clearSaveError();
    resetNote();
    renderAll();
  }

  function applyFieldDialog() {
    if (!dialogContext) return;
    const context = dialogContext;
    const kind = context.kind;
    const meta = FIELD_META[kind];
    const text = els.fieldInput.value.trim();
    if (!text) {
      showSheetError(meta.requiredMessage);
      els.fieldInput.focus();
      return;
    }

    if (context.target.type === "batch") {
      state.batchFields[kind] = text;
      const affected = state.photos.filter(function (photo) { return !photo.custom[kind]; }).length;
      finishFieldChange();
      closeFieldDialog();
      announce(affected
        ? "整批" + meta.label + "已更新，已套用到 " + affected + " 张照片。"
        : "整批" + meta.label + "已更新，当前每张照片都单独改过这项。");
    } else {
      const photo = findPhoto(context.target.photoId);
      if (!photo) return;
      const index = state.photos.indexOf(photo);
      photo.fields[kind] = text;
      photo.custom[kind] = text !== state.batchFields[kind];
      finishFieldChange();
      closeFieldDialog();
      announce("第 " + (index + 1) + " 张的" + meta.label + "已更新" + (photo.custom[kind] ? "，只改了这一张。" : "，已与整批一致。"));
    }
  }

  function useBatchValue() {
    if (!dialogContext || dialogContext.target.type !== "photo") return;
    const context = dialogContext;
    const kind = context.kind;
    const photo = findPhoto(context.target.photoId);
    if (!photo || !state.batchFields[kind]) return;
    const index = state.photos.indexOf(photo);
    photo.fields[kind] = state.batchFields[kind];
    photo.custom[kind] = false;
    finishFieldChange();
    closeFieldDialog();
    announce("第 " + (index + 1) + " 张的" + FIELD_META[kind].label + "已改用整批信息。");
  }

  function onDialogClosed() {
    document.documentElement.classList.remove("is-sheet-open");
    const context = dialogContext;
    const opener = dialogOpener;
    clearSheetError();
    dialogContext = null;
    dialogOpener = null;
    const target = findFieldControl(context);
    if (target && !target.disabled) {
      target.focus({ preventScroll: true });
    } else if (opener && opener.isConnected && !opener.disabled) {
      opener.focus({ preventScroll: true });
    }
  }

  /* ---------- Photo helpers ---------- */

  function icon(name, className) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    if (className) svg.setAttribute("class", className);
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#" + name);
    svg.append(use);
    return svg;
  }

  function inputProblem(message) {
    const error = new Error(message);
    error.inputProblem = true;
    return error;
  }

  function quoteFileName(name) {
    const clean = String(name || "照片").replace(/[\r\n]+/g, " ").slice(0, 26);
    return "“" + clean + "”";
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

  async function loadPhotoImage(url) {
    return new Promise(function (resolve, reject) {
      const image = new Image();
      image.onload = function () { resolve(image); };
      image.onerror = function () { reject(new Error("Image could not be decoded")); };
      image.src = url;
    });
  }

  async function preparePhoto(file) {
    if (!file) throw inputProblem("没有可读取的照片。");
    if (file.size > MAX_FILE_BYTES) throw inputProblem("超过 30 MB，未添加。");
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const format = metadata.detectFormat(head);
    if (!format) throw inputProblem("格式不支持（仅 JPG、PNG、WebP），未添加。");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const objectUrl = URL.createObjectURL(file);
    let dimensions;
    try {
      dimensions = await probeImage(objectUrl);
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      throw inputProblem("无法读取，请换一张有效的照片。");
    }

    let record = { status: "none" };
    try { record = metadata.read(bytes, format) || record; }
    catch (error) { console.warn("Could not read the embedded record", error); record = { status: "invalid" }; }

    const photo = {
      id: nextPhotoId++,
      file: file, bytes: bytes, format: format,
      width: dimensions.width, height: dimensions.height, objectUrl: objectUrl,
      fields: { location: "", description: "" },
      custom: { location: false, description: false },
      recordStatus: record.status,
      recordUsed: false
    };

    if (record.status === "ok" && record.data) {
      FIELD_KINDS.forEach(function (kind) {
        const meta = FIELD_META[kind];
        const raw = typeof record.data[kind] === "string" ? record.data[kind].trim().slice(0, meta.maxLength) : "";
        if (raw) {
          photo.fields[kind] = raw;
          photo.custom[kind] = raw !== state.batchFields[kind];
          photo.recordUsed = true;
        }
      });
    }
    return photo;
  }

  /* ---------- Rendering ---------- */

  function renderShotGrid() {
    els.shotGrid.replaceChildren();
    state.photos.forEach(function (photo, index) {
      const tile = document.createElement("li");
      tile.className = "shot-tile";
      const img = document.createElement("img");
      img.src = photo.objectUrl;
      img.alt = "第 " + (index + 1) + " 张照片预览";
      img.decoding = "async";
      const number = document.createElement("span");
      number.className = "shot-index";
      number.setAttribute("aria-hidden", "true");
      number.textContent = String(index + 1);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "shot-remove";
      remove.dataset.removePhoto = String(photo.id);
      remove.setAttribute("aria-label", "移除第 " + (index + 1) + " 张照片");
      remove.append(icon("i-close"));
      tile.append(img, number, remove);
      els.shotGrid.append(tile);
    });

    const total = state.photos.length;
    els.photoCount.textContent = String(total);
    els.shotTray.hidden = total === 0;
    els.photoEmpty.hidden = total > 0;
    els.cameraLabel.textContent = total ? "继续拍照" : "拍照";
    els.goDetails.hidden = total === 0;
    els.goDetailsLabel.textContent = "填写信息";
    els.goDetailsCount.textContent = total + " 张";
    els.photoCard.classList.toggle("has-photos", total > 0);
  }

  function renderPhotoList() {
    els.photoList.replaceChildren();
    state.photos.forEach(function (photo, index) {
      const fields = getPhotoFields(photo);
      const complete = !!(fields.location && fields.description);
      const item = document.createElement("article");
      item.className = "photo-item";
      item.dataset.photoId = String(photo.id);

      const img = document.createElement("img");
      img.className = "photo-item-thumb";
      img.src = photo.objectUrl;
      img.alt = "第 " + (index + 1) + " 张照片预览";
      img.decoding = "async";

      const body = document.createElement("div");
      body.className = "photo-item-body";
      const header = document.createElement("div");
      header.className = "photo-item-head";
      const title = document.createElement("h4");
      title.className = "photo-item-title";
      title.textContent = "第 " + (index + 1) + " 张";
      const status = document.createElement("span");
      status.className = "photo-status " + (complete ? "is-complete" : "is-todo");
      status.textContent = complete ? "已填好" : "待补全";
      header.append(title, status);
      if (photo.recordUsed) {
        const read = document.createElement("span");
        read.className = "photo-read";
        read.title = "已读取图片里的记录";
        read.append(icon("i-check"), document.createTextNode("已读回"));
        header.append(read);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "photo-remove";
      remove.dataset.removePhoto = String(photo.id);
      remove.setAttribute("aria-label", "移除第 " + (index + 1) + " 张照片");
      remove.append(icon("i-close"));
      header.append(remove);
      body.append(header);

      const fieldWrap = document.createElement("div");
      fieldWrap.className = "photo-item-fields";
      FIELD_KINDS.forEach(function (kind) {
        const meta = FIELD_META[kind];
        const value = fields[kind];
        const custom = !!photo.custom[kind];
        const button = document.createElement("button");
        button.type = "button";
        button.className = "photo-field" + (value ? "" : " is-missing");
        button.dataset.photoId = String(photo.id);
        button.dataset.kind = kind;
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-controls", "fieldDialog");
        button.setAttribute("aria-describedby", "saveError");

        const label = document.createElement("span");
        label.className = "photo-field-label";
        label.textContent = meta.shortLabel;
        const valueNode = document.createElement("span");
        valueNode.className = "photo-field-value";
        valueNode.textContent = value || "填写";
        button.append(label, valueNode);
        if (value) {
          const origin = document.createElement("span");
          origin.className = "photo-origin" + (custom ? " is-custom" : "");
          origin.textContent = custom ? "本张" : "整批";
          button.append(origin);
        }
        button.append(icon("i-chevron", "photo-field-chevron"));
        fieldWrap.append(button);
      });
      body.append(fieldWrap);
      item.append(img, body);
      els.photoList.append(item);
    });
  }

  function updateDetailsSummary() {
    const total = state.photos.length;
    if (!total) {
      els.detailsCount.textContent = "0 / 0";
      els.detailsCount.setAttribute("aria-label", "已填好 0 / 0 张");
      els.detailsCount.classList.remove("is-done");
      return;
    }
    const done = state.photos.filter(photoIsComplete).length;
    els.detailsCount.textContent = done + " / " + total;
    els.detailsCount.setAttribute("aria-label", "已填好 " + done + " / " + total + " 张");
    els.detailsCount.classList.toggle("is-done", done === total);
  }

  function saveLabelText() {
    const total = state.photos.length;
    return total ? "保存 " + total + " 张" : "保存照片";
  }

  function updateSaveLabel() {
    els.saveLabel.textContent = saveLabelText();
    els.saveMode.textContent = state.watermark ? "带水印" : "原格式";
    els.saveMode.hidden = state.saving || !state.photos.length;
  }

  function updateFlowSteps(isDetails) {
    els.flowCapture.classList.toggle("is-active", !isDetails);
    els.flowCapture.classList.toggle("is-complete", isDetails);
    els.flowDetails.classList.toggle("is-active", isDetails);
    if (isDetails) {
      els.flowCapture.removeAttribute("aria-current");
      els.flowDetails.setAttribute("aria-current", "step");
    } else {
      els.flowDetails.removeAttribute("aria-current");
      els.flowCapture.setAttribute("aria-current", "step");
    }
  }

  function updateBusyUI() {
    const busy = state.loadingPhoto || state.saving;
    els.cameraTrigger.disabled = busy;
    els.galleryTrigger.disabled = busy;
    els.goDetails.disabled = busy || state.photos.length === 0;
    els.backToCapture.disabled = busy;
    els.saveButton.disabled = busy;
    els.watermarkToggle.disabled = busy;
    FIELD_KINDS.forEach(function (kind) { fieldTrigger(kind).disabled = busy; });
    els.shotGrid.querySelectorAll(".shot-remove").forEach(function (button) { button.disabled = busy; });
    els.photoList.querySelectorAll(".photo-field, .photo-remove").forEach(function (button) { button.disabled = busy; });
    if (state.loadingPhoto) els.photoCard.setAttribute("aria-busy", "true");
    else els.photoCard.removeAttribute("aria-busy");
    if (state.saving) {
      els.saveButton.setAttribute("aria-busy", "true");
      els.detailsView.setAttribute("aria-busy", "true");
    } else {
      els.saveButton.removeAttribute("aria-busy");
      els.detailsView.removeAttribute("aria-busy");
    }
  }

  function renderAll() {
    renderShotGrid();
    FIELD_KINDS.forEach(updateFieldUI);
    renderPhotoList();
    updateDetailsSummary();
    updateSaveLabel();
    updateFlowSteps(state.view === "details");
    updateBusyUI();
  }

  function showView(view) {
    if (view === "details" && state.photos.length === 0) return;
    state.view = view;
    const isDetails = view === "details";
    els.captureView.hidden = isDetails;
    els.detailsView.hidden = !isDetails;
    renderAll();
    window.scrollTo(0, 0);
    const heading = isDetails ? els.detailsTitle : els.captureTitle;
    if (heading && typeof heading.focus === "function") heading.focus({ preventScroll: true });
  }

  /* ---------- Reading several files, and removing one photo ---------- */

  async function handlePhotoFiles(fileList) {
    if (state.loadingPhoto || state.saving) return;
    const files = Array.from(fileList || []);
    if (!files.length) return;

    state.loadingPhoto = true;
    updateBusyUI();
    clearPhotoError();
    clearSaveError();

    let added = 0;
    let readCount = 0;
    let invalidCount = 0;
    const failures = [];

    for (let index = 0; index < files.length; index += 1) {
      els.photoInfo.textContent = files.length > 1
        ? "正在读取 " + (index + 1) + " / " + files.length + " 张照片…"
        : "正在读取照片…";
      try {
        const photo = await preparePhoto(files[index]);
        state.photos.push(photo);
        added += 1;
        if (photo.recordUsed) readCount += 1;
        if (photo.recordStatus === "invalid") invalidCount += 1;
        resetNote();
        renderAll();
      } catch (error) {
        if (error && error.inputProblem) {
          failures.push(quoteFileName(files[index].name) + error.message);
        } else {
          console.error(error);
          failures.push(quoteFileName(files[index].name) + "读取失败，未添加。");
        }
      }
    }

    state.loadingPhoto = false;
    els.photoInfo.textContent = DEFAULT_PHOTO_INFO;
    renderAll();

    const messages = [];
    if (failures.length) {
      let failureText = failures.slice(0, 2).join(" ");
      if (failures.length > 2) failureText += " 另有 " + (failures.length - 2) + " 张未添加。";
      messages.push(failureText);
    }
    if (invalidCount) messages.push("有 " + invalidCount + " 张照片里的旧记录无法读取，已添加，可手动填写。");
    if (messages.length) showPhotoError(messages.join(" ")); else clearPhotoError();

    if (added) {
      announce("已添加 " + added + " 张照片，共 " + state.photos.length + " 张。"
        + (readCount ? "其中 " + readCount + " 张已读回原记录。" : "")
        + (failures.length ? " " + failures.length + " 张未添加。" : ""));
    }
  }

  function removePhotoById(id) {
    if (state.loadingPhoto || state.saving) return;
    const index = state.photos.findIndex(function (photo) { return photo.id === id; });
    if (index < 0) return;
    const wasDetails = state.view === "details";
    const removed = state.photos.splice(index, 1)[0];
    URL.revokeObjectURL(removed.objectUrl);

    clearFieldErrors();
    clearSaveError();
    clearPhotoError();
    resetNote();

    if (!state.photos.length) {
      if (wasDetails) showView("capture"); else renderAll();
      announce("已移除第 " + (index + 1) + " 张照片，现在没有照片。");
      els.cameraTrigger.focus({ preventScroll: true });
      return;
    }

    const nextPhoto = state.photos[index] || state.photos[index - 1];
    renderAll();
    announce("已移除第 " + (index + 1) + " 张照片，还剩 " + state.photos.length + " 张。");
    window.requestAnimationFrame(function () {
      let target = null;
      if (wasDetails) {
        target = els.photoList.querySelector('.photo-field[data-photo-id="' + nextPhoto.id + '"]');
      } else {
        target = els.shotGrid.querySelector('.shot-remove[data-remove-photo="' + nextPhoto.id + '"]');
      }
      if (!target) target = els.cameraTrigger;
      if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
    });
  }

  /* ---------- Validation ---------- */

  function validateForSave() {
    clearSaveError();
    if (!state.photos.length) {
      showPhotoError("请先拍照或上传现场照片。");
      els.cameraTrigger.focus();
      return false;
    }

    clearFieldErrors();
    const missing = [];
    const missingInherited = { location: false, description: false };
    let firstInvalid = null;

    state.photos.forEach(function (photo, index) {
      let photoMissing = false;
      FIELD_KINDS.forEach(function (kind) {
        if (getPhotoField(photo, kind)) return;
        photoMissing = true;
        if (!photo.custom[kind]) missingInherited[kind] = true;
        const control = els.photoList.querySelector('.photo-field[data-photo-id="' + photo.id + '"][data-kind="' + kind + '"]');
        if (control) {
          control.setAttribute("aria-invalid", "true");
          control.classList.add("is-invalid");
          if (!firstInvalid) firstInvalid = control;
        }
      });
      if (photoMissing) missing.push(index + 1);
    });

    FIELD_KINDS.forEach(function (kind) {
      if (!missingInherited[kind]) return;
      const affected = state.photos.filter(function (photo) {
        return !photo.custom[kind] && !getPhotoField(photo, kind);
      }).length;
      setFieldError(kind, "整批" + FIELD_META[kind].label + "还没填，影响 " + affected + " 张照片。");
    });

    if (!missing.length) return true;

    let shown = missing.slice(0, 8).join("、");
    if (missing.length > 8) shown += "…";
    showSaveError("还有 " + missing.length + " 张照片的信息没填完整（第 " + shown + " 张）。请补齐标红的字段再保存。");

    const firstBatchMissing = FIELD_KINDS.find(function (kind) { return missingInherited[kind]; });
    const focusTarget = firstBatchMissing ? fieldTrigger(firstBatchMissing) : firstInvalid;
    if (focusTarget) focusTarget.focus();
    announce("还有 " + missing.length + " 张照片的信息没填完整，请补齐标红的字段。");
    return false;
  }

  /* ---------- Download names and the visible footer watermark ---------- */

  function localStamp(when) {
    return when.getFullYear() + pad2(when.getMonth() + 1) + pad2(when.getDate())
      + "_" + pad2(when.getHours()) + pad2(when.getMinutes()) + pad2(when.getSeconds());
  }

  function buildDownloadName(format, when, index, total) {
    const sequence = total > 1 ? "_" + pad2(index + 1) : "";
    return "现场记录_" + localStamp(when) + sequence + "." + EXTENSIONS[format];
  }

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
    const image = await loadPhotoImage(photo.objectUrl);
    ctx.drawImage(image, 0, 0, photo.width, photo.height);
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
    const renderedHeight = canvas.height;
    canvas.width = 1;
    canvas.height = 1;
    return { blob: blob, height: renderedHeight };
  }

  function startDownload(blob, filename) {
    const downloadUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = downloadUrl;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(function () { URL.revokeObjectURL(downloadUrl); }, 60000);
  }

  function setExportHint(message, tone) {
    els.exportHint.textContent = message;
    els.exportHint.hidden = !message;
    els.exportHint.classList.toggle("is-success", tone === "success");
  }

  function disposeExportSession() {
    const session = exportSession;
    if (!session) return;
    exportSession = null;
    session.urls.forEach(function (url) { URL.revokeObjectURL(url); });
    els.exportList.replaceChildren();
    document.documentElement.classList.remove("is-sheet-open");
  }

  function onExportClosed() {
    disposeExportSession();
    if (!els.saveButton.disabled) els.saveButton.focus({ preventScroll: true });
  }

  function openExportDialog(outputs, savedAt) {
    if (exportSession) disposeExportSession();

    let files;
    const urls = [];
    try {
      files = outputs.map(function (output) {
        return new File([output.bytes], output.name, { type: output.type, lastModified: savedAt.getTime() });
      });
      files.forEach(function (file) { urls.push(URL.createObjectURL(file)); });
    } catch (error) {
      urls.forEach(function (url) { URL.revokeObjectURL(url); });
      throw error;
    }

    let shareSupported = false;
    try {
      shareSupported = typeof navigator.share === "function"
        && (typeof navigator.canShare !== "function" || navigator.canShare({ files: files }));
    } catch (_) { shareSupported = false; }

    const session = { files: files, urls: urls, shareSupported: shareSupported, sharing: false };
    exportSession = session;

    els.exportTitle.textContent = files.length + " 张照片已生成";
    els.exportCount.textContent = files.length + " 张";
    els.exportList.replaceChildren();
    files.forEach(function (file, index) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.className = "export-item";
      link.href = urls[index];
      link.download = file.name;
      link.dataset.exportIndex = String(index);
      link.setAttribute("aria-label", "保存第 " + (index + 1) + " 张照片");

      const thumb = document.createElement("img");
      thumb.className = "export-thumb";
      thumb.src = urls[index];
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.decoding = "async";

      const copy = document.createElement("span");
      copy.className = "export-item-copy";
      const ordinal = document.createElement("span");
      ordinal.className = "export-item-title";
      ordinal.textContent = "第 " + (index + 1) + " 张";
      const name = document.createElement("span");
      name.className = "export-item-name";
      name.textContent = file.name;
      copy.append(ordinal, name);

      const action = document.createElement("span");
      action.className = "export-save";
      action.append(icon("i-download"), document.createTextNode("保存"));

      link.append(thumb, copy, action);
      item.append(link);
      els.exportList.append(item);
    });

    els.shareLabel.textContent = "分享 " + files.length + " 张照片";
    els.shareButton.disabled = false;
    els.shareButton.removeAttribute("aria-busy");
    els.shareButton.hidden = !shareSupported;
    els.exportFallback.open = !shareSupported;
    els.exportError.textContent = "";
    els.exportError.hidden = true;
    setExportHint(shareSupported ? "" : "当前浏览器不能分享多张，请逐张保存。", "");

    try {
      els.exportDialog.showModal();
      document.documentElement.classList.add("is-sheet-open");
      if (shareSupported) {
        els.shareButton.focus({ preventScroll: true });
      } else {
        const firstDownload = els.exportList.querySelector(".export-item");
        if (firstDownload) firstDownload.focus({ preventScroll: true });
      }
      announce(files.length + " 张照片已生成。");
    } catch (error) {
      if (els.exportDialog.open) els.exportDialog.close();
      disposeExportSession();
      throw error;
    }
  }

  async function shareGeneratedPhotos() {
    const session = exportSession;
    if (!session || session.sharing || !session.shareSupported) return;
    session.sharing = true;
    els.shareButton.disabled = true;
    els.shareButton.setAttribute("aria-busy", "true");
    els.shareLabel.textContent = "正在打开分享…";
    els.exportError.textContent = "";
    els.exportError.hidden = true;
    setExportHint("", "");

    try {
      await navigator.share({ files: session.files });
      if (exportSession !== session) return;
      setExportHint("已交给系统，请确认保存位置。", "success");
    } catch (error) {
      if (exportSession !== session) return;
      if (error && error.name === "AbortError") {
        setExportHint("已取消分享。", "");
      } else {
        els.exportError.textContent = "没有打开系统分享。请重试，或在下方逐张保存。";
        els.exportError.hidden = false;
        els.exportFallback.open = true;
        announce("没有打开系统分享，请重试或逐张保存。");
      }
    } finally {
      if (exportSession === session) {
        session.sharing = false;
        els.shareButton.disabled = false;
        els.shareButton.removeAttribute("aria-busy");
        els.shareLabel.textContent = "分享 " + session.files.length + " 张照片";
      }
    }
  }

  async function handleSave() {
    if (state.loadingPhoto || state.saving) return;
    clearSaveError();
    if (!validateForSave()) return;

    const photos = state.photos.slice();
    const fieldsList = photos.map(getPhotoFields);
    const total = photos.length;
    const useWatermark = state.watermark;

    if (useWatermark) {
      const tooBig = photos.findIndex(function (photo) { return photo.width * photo.height > WATERMARK_MAX_PIXELS; });
      if (tooBig !== -1) {
        const message = total > 1
          ? "第 " + (tooBig + 1) + " 张照片超过 2400 万像素，加水印可能耗尽手机内存。请关闭「现场水印」，改用原图保存整批。"
          : "这张照片超过 2400 万像素，加水印可能耗尽手机内存。请关闭「现场水印」，改用原图保存。";
        showSaveError(message);
        announce("照片像素过多，请关闭现场水印后保存原图。");
        return;
      }
    }

    const savedAt = new Date();
    state.saving = true;
    resetNote();
    els.saveMode.hidden = true;
    els.saveLabel.textContent = total === 1
      ? (useWatermark ? "正在生成水印…" : "正在生成…")
      : (useWatermark ? "正在生成 1/" + total + " 张…" : "正在保存 1/" + total + " 张…");
    updateBusyUI();
    let failedIndex = 0;
    let generatedAll = false;

    try {
      const outputs = [];
      for (let index = 0; index < total; index += 1) {
        failedIndex = index;
        if (total > 1) {
          els.saveLabel.textContent = (useWatermark ? "正在生成 " : "正在保存 ") + (index + 1) + "/" + total + " 张…";
        }
        if (index > 0) await new Promise(function (resolve) { window.setTimeout(resolve, 0); });

        const photo = photos[index];
        const fields = fieldsList[index];
        let output;
        let outputFormat;

        if (useWatermark) {
          const marked = await renderWatermarkedPhoto(photo, fields, savedAt);
          const markedBytes = new Uint8Array(await marked.blob.arrayBuffer());
          outputFormat = "jpeg";
          output = metadata.embed(markedBytes, outputFormat, { location: fields.location, description: fields.description, savedAt: savedAt });
        } else {
          outputFormat = photo.format;
          output = metadata.embed(photo.bytes, outputFormat, { location: fields.location, description: fields.description, savedAt: savedAt });
        }

        const check = metadata.read(output, outputFormat);
        if (check.status !== "ok" || check.data.location !== fields.location || check.data.description !== fields.description) {
          throw new Error("Saved record did not verify");
        }
        outputs.push({ name: buildDownloadName(outputFormat, savedAt, index, total), bytes: output, type: MIME_TYPES[outputFormat] });
      }

      generatedAll = true;
      if (total === 1) {
        startDownload(new Blob([outputs[0].bytes], { type: outputs[0].type }), outputs[0].name);
        setNote("已保存，正在下载", "success");
      } else {
        openExportDialog(outputs, savedAt);
      }
    } catch (error) {
      console.error(error);
      resetNote();
      let message;
      if (generatedAll && total > 1) {
        message = "照片已生成，但保存面板没有打开。请重试；原照片没有被改动。";
      } else if (generatedAll) {
        message = "照片已生成，但下载没有开始。请重试。原照片没有被改动。";
      } else if (total === 1) {
        message = useWatermark
          ? "生成带水印照片时遇到问题。请重试，或关闭「现场水印」后保存原图（原照片没有被改动）。"
          : "生成新照片时遇到问题，请重试。原照片没有被改动。";
      } else {
        message = useWatermark
          ? "第 " + (failedIndex + 1) + " 张照片生成时遇到问题。保存已中断，原照片没有被改动；请重试，或关闭「现场水印」后保存原图。"
          : "第 " + (failedIndex + 1) + " 张照片生成时遇到问题。保存已中断，原照片没有被改动；请重试。";
      }
      showSaveError(message);
      announce("保存中断，请查看提示。");
    } finally {
      state.saving = false;
      updateSaveLabel();
      updateBusyUI();
    }
  }

/* ---------- Events ---------- */

  function bindEvents() {
    els.cameraTrigger.addEventListener("click", function () { els.cameraInput.click(); });
    els.galleryTrigger.addEventListener("click", function () { els.galleryInput.click(); });

    [els.cameraInput, els.galleryInput].forEach(function (input) {
      input.addEventListener("change", function () {
        const files = input.files ? Array.from(input.files) : [];
        input.value = "";
        if (files.length) handlePhotoFiles(files);
      });
    });

    FIELD_KINDS.forEach(function (kind) {
      fieldTrigger(kind).addEventListener("click", function () {
        openFieldDialog(kind, { type: "batch" });
      });
    });

    els.photoList.addEventListener("click", function (event) {
      const field = event.target.closest ? event.target.closest(".photo-field") : null;
      if (field) {
        if (field.disabled) return;
        openFieldDialog(field.dataset.kind, { type: "photo", photoId: Number(field.dataset.photoId) });
        return;
      }
      const remove = event.target.closest ? event.target.closest("[data-remove-photo]") : null;
      if (remove) removePhotoById(Number(remove.dataset.removePhoto));
    });

    els.shotGrid.addEventListener("click", function (event) {
      const remove = event.target.closest ? event.target.closest("[data-remove-photo]") : null;
      if (remove) removePhotoById(Number(remove.dataset.removePhoto));
    });

    els.goDetails.addEventListener("click", function () {
      if (!state.loadingPhoto && !state.saving) showView("details");
    });
    els.backToCapture.addEventListener("click", function () {
      if (!state.loadingPhoto && !state.saving) showView("capture");
    });

    els.fieldInput.addEventListener("input", function () {
      clearSheetError();
      syncDialogState();
    });
    els.sheetApply.addEventListener("click", applyFieldDialog);
    els.sheetCancel.addEventListener("click", closeFieldDialog);
    els.sheetClose.addEventListener("click", closeFieldDialog);
    els.useBatchButton.addEventListener("click", useBatchValue);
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
    els.shareButton.addEventListener("click", shareGeneratedPhotos);
    els.exportClose.addEventListener("click", function () { els.exportDialog.close(); });
    els.exportDialog.addEventListener("click", function (event) {
      if (event.target === els.exportDialog) els.exportDialog.close();
    });
    els.exportDialog.addEventListener("close", onExportClosed);
    els.watermarkToggle.addEventListener("change", function () {
      state.watermark = els.watermarkToggle.checked;
      clearSaveError();
      updateWatermarkUI();
      updateSaveLabel();
      resetNote();
      announce(state.watermark ? "已开启现场水印，保存时附在每张照片底部。" : "已关闭现场水印，将无损保存原图并写入信息。");
    });

    window.addEventListener("pagehide", function (event) {
      if (!event.persisted) {
        disposeExportSession();
        state.photos.forEach(function (photo) { URL.revokeObjectURL(photo.objectUrl); });
      }
    });
  }

  function updateWatermarkUI() {
    els.watermarkToggle.checked = state.watermark;
    els.watermarkState.textContent = state.watermark ? "已开启" : "已关闭";
    els.watermarkState.classList.toggle("is-off", !state.watermark);
  }

  function init() {
    bindEvents();
    updateWatermarkUI();
    renderAll();
    resetNote();
    updateBusyUI();
  }

  init();
})();
