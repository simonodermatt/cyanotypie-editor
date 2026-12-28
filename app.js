/* =====================================================================
   Cyanotypie-Editor — 100 % lokaler Browser-Editor für Negativ-Folien
   Single Source of Truth für simonodermatt/cyanotypie-editor & kunstArchiv
   Unterstützt JPG, PNG, WebP, BMP und TIFF (8-/16-Bit via self-hosted UTIF.js).
   ===================================================================== */

(function () {
  "use strict";

  const MAX_PREVIEW_DIM = 1400;
  const MAX_EXPORT_HARD_CAP = 8000;

  // Exakter kunstArchiv-Standard (analog server/processors.py:process_cyanotypie_foil):
  // Graustufen -> Invertieren -> Kontrast 1.40 -> horizontal spiegeln
  const PRESETS = {
    kunstarchiv: {
      invert: true,
      mirrorX: true,
      mirrorY: false,
      sCurve: false,
      contrast: 1.4,
      brightness: 0,
      gamma: 1.0,
      blackPoint: 0,
      whitePoint: 100,
      sharpen: 0,
    },
    graphic: {
      invert: true,
      mirrorX: true,
      mirrorY: false,
      sCurve: true,
      contrast: 1.75,
      brightness: 0,
      gamma: 0.95,
      blackPoint: 8,
      whitePoint: 92,
      sharpen: 1,
    },
    halftone: {
      invert: true,
      mirrorX: true,
      mirrorY: false,
      sCurve: false,
      contrast: 1.2,
      brightness: 4,
      gamma: 1.15,
      blackPoint: 2,
      whitePoint: 98,
      sharpen: 0,
    },
    neutral: {
      invert: false,
      mirrorX: false,
      mirrorY: false,
      sCurve: false,
      contrast: 1.0,
      brightness: 0,
      gamma: 1.0,
      blackPoint: 0,
      whitePoint: 100,
      sharpen: 0,
    },
  };

  // Farbtöne für die Cyanotypie-Vorschau (Papierweiss -> belichteter Ton)
  const CYANO_TONES = {
    prussian: { paper: [248, 251, 255], ink: [13, 53, 96] },
    deep: { paper: [246, 249, 253], ink: [6, 27, 53] },
    cyan: { paper: [247, 252, 255], ink: [23, 90, 130] },
    tea: { paper: [248, 245, 238], ink: [58, 44, 34] },
  };

  const urlParams = new URLSearchParams(window.location.search);
  const IS_EMBED = urlParams.get("embed") === "1";

  const DIN_FORMATS = {
    A5: { w: 148, h: 210 },
    A4: { w: 210, h: 297 },
    A3: { w: 297, h: 420 },
  };
  const ROW_LETTERS = "ABCDEFGHIJ";

  const state = {
    sourceCanvas: null, // Original oriented canvas (up to full resolution)
    previewBaseCanvas: null, // Downscaled rotated/flipped canvas for fast live preview
    sourceName: "",
    sourceStem: "motiv",
    sourceBitDepth: "8-Bit",
    sourceWidth: 0,
    sourceHeight: 0,
    rotation: 0, // 0, 90, 180, 270
    viewMode: "foil", // foil | cyano | original | compare
    comparePos: 0.5,
    tone: "prussian",
    activePreset: "kunstarchiv",
    mat: "light",
    settings: { ...PRESETS.kunstarchiv },
    print: {
      format: "free", // free | A5 | A4 | A3
      orientation: "auto", // auto | portrait | landscape
      maxDim: 0,
      dpi: 300,
      borderMm: 0,
      cropMarks: false,
      stepWedge: false,
      showLabel: false,
      labelText: "",
      tilingEnabled: false,
      tileFormat: "A4", // A5 | A4 | A3
      tileCols: 2,
      tileRows: 2,
      tileOverlapMm: 10,
      tileMarks: true,
      activeTile: -1, // -1 = Übersicht, 0..N-1 = Einzelkachel
    },
    embed: {
      active: IS_EMBED,
      parentOrigin: null,
      artworkCode: urlParams.get("work") || "",
      relDir: urlParams.get("dir") || "",
      sourceTarget: null,
    },
    deferredInstallPrompt: null,
    renderTimer: null,
    toastTimer: null,
  };

  const els = {
    embedBanner: document.getElementById("embed-banner"),
    embedWorkCode: document.getElementById("embed-work-code"),
    embedStatusText: document.getElementById("embed-status-text"),
    saveArchiveBox: document.getElementById("save-archive-box"),
    btnSaveArchive: document.getElementById("btn-save-archive"),
    toast: document.getElementById("toast"),

    btnInstallApp: document.getElementById("btn-install-app"),
    footerInstallLink: document.getElementById("footer-install-link"),
    installModalBackdrop: document.getElementById("install-modal-backdrop"),
    btnCloseInstallModal: document.getElementById("btn-close-install-modal"),
    btnDismissInstallModal: document.getElementById("btn-dismiss-install-modal"),
    installNativeWrap: document.getElementById("install-native-wrap"),
    btnTriggerNativeInstall: document.getElementById("btn-trigger-native-install"),
    inpInstallLink: document.getElementById("inp-install-link"),
    btnCopyInstallLink: document.getElementById("btn-copy-install-link"),
    btnShareInstallLink: document.getElementById("btn-share-install-link"),

    uploadStage: document.getElementById("upload-stage"),
    dropzone: document.getElementById("dropzone"),
    fileInput: document.getElementById("file-input"),
    cameraInput: document.getElementById("camera-input"),
    btnPickFile: document.getElementById("btn-pick-file"),
    btnTakePhoto: document.getElementById("btn-take-photo"),
    btnLoadSample: document.getElementById("btn-load-sample"),

    editorLayout: document.getElementById("editor-layout"),
    tileNavBar: document.getElementById("tile-nav-bar"),
    stageViewport: document.getElementById("stage-viewport"),
    stageLoading: document.getElementById("stage-loading"),
    stageLoadingText: document.getElementById("stage-loading-text"),
    canvasFrame: document.getElementById("canvas-frame"),
    previewCanvas: document.getElementById("preview-canvas"),
    compareLayer: document.getElementById("compare-layer"),
    compareCanvas: document.getElementById("compare-canvas"),
    compareHandle: document.getElementById("compare-handle"),
    compareTagLeft: document.getElementById("compare-tag-left"),
    compareTagRight: document.getElementById("compare-tag-right"),

    statusFilename: document.getElementById("status-filename"),
    statusDimensions: document.getElementById("status-dimensions"),
    statusPrintSize: document.getElementById("status-print-size"),
    statusBitdepth: document.getElementById("status-bitdepth"),
    statusOrientation: document.getElementById("status-orientation"),

    histogramCanvas: document.getElementById("histogram-canvas"),
    histBlack: document.getElementById("hist-black"),
    histMean: document.getElementById("hist-mean"),
    histWhite: document.getElementById("hist-white"),

    btnAutoLevels: document.getElementById("btn-auto-levels"),
    btnResetAll: document.getElementById("btn-reset-all"),
    btnNewImage: document.getElementById("btn-new-image"),

    presetGrid: document.getElementById("preset-grid"),
    btnInvert: document.getElementById("btn-invert"),
    btnMirrorX: document.getElementById("btn-mirror-x"),
    btnMirrorY: document.getElementById("btn-mirror-y"),
    btnSCurve: document.getElementById("btn-scurve"),
    btnRotateLeft: document.getElementById("btn-rotate-left"),
    btnRotateRight: document.getElementById("btn-rotate-right"),

    rngContrast: document.getElementById("rng-contrast"),
    rngBrightness: document.getElementById("rng-brightness"),
    rngGamma: document.getElementById("rng-gamma"),
    rngBlack: document.getElementById("rng-black"),
    rngWhite: document.getElementById("rng-white"),
    rngSharpen: document.getElementById("rng-sharpen"),

    valContrast: document.getElementById("val-contrast"),
    valBrightness: document.getElementById("val-brightness"),
    valGamma: document.getElementById("val-gamma"),
    valBlack: document.getElementById("val-black"),
    valWhite: document.getElementById("val-white"),
    valSharpen: document.getElementById("val-sharpen"),

    toneRow: document.getElementById("tone-row"),

    formatBtnGroup: document.getElementById("format-btn-group"),
    valFormatDims: document.getElementById("val-format-dims"),
    orientWrap: document.getElementById("orient-wrap"),
    orientBtnGroup: document.getElementById("orient-btn-group"),
    valOrientLabel: document.getElementById("val-orient-label"),

    chkTileEnabled: document.getElementById("chk-tile-enabled"),
    tileOptions: document.getElementById("tile-options"),
    tilePresetRow: document.getElementById("tile-preset-row"),
    inpTileCols: document.getElementById("inp-tile-cols"),
    inpTileRows: document.getElementById("inp-tile-rows"),
    inpTileOverlap: document.getElementById("inp-tile-overlap"),
    selTileFormat: document.getElementById("sel-tile-format"),
    chkTileMarks: document.getElementById("chk-tile-marks"),

    selMaxDim: document.getElementById("sel-max-dim"),
    selDpi: document.getElementById("sel-dpi"),
    inpBorderMm: document.getElementById("inp-border-mm"),
    chkCropMarks: document.getElementById("chk-crop-marks"),
    chkStepWedge: document.getElementById("chk-step-wedge"),
    chkLabel: document.getElementById("chk-label"),
    labelTextWrap: document.getElementById("label-text-wrap"),
    inpLabelText: document.getElementById("inp-label-text"),
    printSummary: document.getElementById("print-summary"),

    inpExportName: document.getElementById("inp-export-name"),
    exportSingleBox: document.getElementById("export-single-box"),
    exportTiledBox: document.getElementById("export-tiled-box"),
    selExportFmt: document.getElementById("sel-export-fmt"),
    btnDownloadZip: document.getElementById("btn-download-zip"),
    btnDownloadActiveTile: document.getElementById("btn-download-active-tile"),
    btnDownloadPng: document.getElementById("btn-download-png"),
    btnDownloadTiff: document.getElementById("btn-download-tiff"),
    btnDownloadJpg: document.getElementById("btn-download-jpg"),
  };

  /* -------------------------------------------------------------------
     Helpers & Notifications
     ------------------------------------------------------------------- */
  function showToast(msg, isError = false, duration = 3400) {
    clearTimeout(state.toastTimer);
    els.toast.textContent = msg;
    els.toast.classList.toggle("is-error", isError);
    els.toast.hidden = false;
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, duration);
  }

  function setLoading(active, text = "Bild wird vorbereitet…") {
    els.stageLoading.hidden = !active;
    els.stageLoadingText.textContent = text;
  }

  function clamp255(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  function sanitizeStem(name) {
    const base = (name || "motiv").replace(/\.[^.]+$/, "");
    const clean = base
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    return clean || "motiv";
  }

  function isTiffFile(name, type) {
    const ext = (name || "").toLowerCase();
    return (
      type === "image/tiff" ||
      ext.endsWith(".tif") ||
      ext.endsWith(".tiff")
    );
  }

  /* -------------------------------------------------------------------
     Image Decoding (including 8/16-bit TIFF via self-hosted UTIF.js)
     ------------------------------------------------------------------- */
  async function decodeTiffBuffer(arrayBuffer) {
    if (typeof UTIF === "undefined") {
      throw new Error("TIFF-Decoder (UTIF.js) ist nicht geladen.");
    }
    const ifds = UTIF.decode(arrayBuffer);
    if (!ifds || ifds.length === 0) {
      throw new Error("Ungültige oder leere TIFF-Datei.");
    }
    const page = ifds[0];
    UTIF.decodeImage(arrayBuffer, page);

    const bps = page.t258 && page.t258[0] ? page.t258[0] : 8;
    const spp = page.t277 && page.t277[0] ? page.t277[0] : 1;
    const bitLabel = bps > 8 ? `${bps * spp}-Bit (${bps} bpc TIFF)` : `${bps * spp}-Bit TIFF`;

    const rgba = UTIF.toRGBA8(page);
    const w = page.width;
    const h = page.height;
    if (!w || !h) {
      throw new Error("TIFF-Bildmasse konnten nicht gelesen werden.");
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const imgData = new ImageData(new Uint8ClampedArray(rgba), w, h);
    ctx.putImageData(imgData, 0, 0);

    return { canvas, width: w, height: h, bitDepth: bitLabel };
  }

  async function decodeStandardBlob(blob) {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        return {
          canvas,
          width: canvas.width,
          height: canvas.height,
          bitDepth: "8-Bit",
        };
      } catch {
        // Fall back to <img> decoding
      }
    }

    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Bild konnte nicht dekodiert werden."));
        el.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return {
        canvas,
        width: canvas.width,
        height: canvas.height,
        bitDepth: "8-Bit",
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function loadFromBuffer(buffer, filename, mimeType) {
    state.uploadStageWasShown = !els.uploadStage.hidden;
    els.uploadStage.hidden = true;
    els.editorLayout.hidden = false;
    setLoading(true, "Datei wird lokal geladen…");

    try {
      let decoded;
      if (isTiffFile(filename, mimeType)) {
        decoded = await decodeTiffBuffer(buffer);
      } else {
        const blob = new Blob([buffer], { type: mimeType || "image/png" });
        decoded = await decodeStandardBlob(blob);
      }

      // Guard extremely huge scans for browser canvas memory safety
      let finalCanvas = decoded.canvas;
      let cappedNote = "";
      if (Math.max(decoded.width, decoded.height) > MAX_EXPORT_HARD_CAP) {
        const scale = MAX_EXPORT_HARD_CAP / Math.max(decoded.width, decoded.height);
        const tw = Math.round(decoded.width * scale);
        const th = Math.round(decoded.height * scale);
        const scaled = document.createElement("canvas");
        scaled.width = tw;
        scaled.height = th;
        const sctx = scaled.getContext("2d");
        sctx.imageSmoothingQuality = "high";
        sctx.drawImage(decoded.canvas, 0, 0, tw, th);
        finalCanvas = scaled;
        cappedNote = ` (skaliert auf ${tw}×${th} px)`;
      }

      state.sourceCanvas = finalCanvas;
      state.sourceName = filename || "motiv.png";
      state.sourceStem = sanitizeStem(state.sourceName);
      state.sourceWidth = finalCanvas.width;
      state.sourceHeight = finalCanvas.height;
      state.sourceBitDepth = decoded.bitDepth;
      state.rotation = 0;

      els.inpExportName.value = `negativ_${state.sourceStem}`;
      if (!els.inpLabelText.value) {
        const today = new Date().toISOString().slice(0, 10);
        const codePart = state.embed.artworkCode ? `${state.embed.artworkCode} · ` : "";
        els.inpLabelText.value = `${codePart}${today} · K ${state.settings.contrast.toFixed(2)}`;
        state.print.labelText = els.inpLabelText.value;
      }

      rebuildPreviewBase();
      syncControlsToUI();
      renderPreview();
      showToast(`Geladen: ${state.sourceName}${cappedNote}`);
    } catch (err) {
      if (!state.sourceCanvas) {
        els.editorLayout.hidden = true;
        els.uploadStage.hidden = false;
      }
      showToast(`Fehler beim Laden: ${err.message}`, true, 5000);
    } finally {
      setLoading(false);
    }
  }

  async function handleFileSelection(file) {
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await loadFromBuffer(buffer, file.name, file.type);
  }

  /* -------------------------------------------------------------------
     Botanical Sample Generator (100 % local, zero asset download)
     ------------------------------------------------------------------- */
  function loadSampleArtwork() {
    const w = 1200;
    const h = 1560;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Soft bright warm paper background (so negative foil turns deep dark!)
    const bg = ctx.createRadialGradient(w * 0.45, h * 0.4, 80, w * 0.5, h * 0.5, h * 0.72);
    bg.addColorStop(0, "#fdfcfa");
    bg.addColorStop(0.75, "#ebe7df");
    bg.addColorStop(1, "#d5cfc4");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle botanical paper grain
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 7 - 3.5;
      d[i] = clamp255(d[i] + n);
      d[i + 1] = clamp255(d[i + 1] + n);
      d[i + 2] = clamp255(d[i + 2] + n);
    }
    ctx.putImageData(img, 0, 0);

    // Draw fern frond silhouette with subtle translucency (realistic photogram!)
    function drawFern(cx, baseY, len, angle, scale) {
      ctx.save();
      ctx.translate(cx, baseY);
      ctx.rotate(angle);
      ctx.scale(scale, scale);

      // Main curved stem
      ctx.strokeStyle = "rgba(22, 30, 38, 0.92)";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(38, -len * 0.48, -14, -len);
      ctx.stroke();

      // Leaflets
      const pairs = 22;
      for (let i = 2; i < pairs; i++) {
        const t = i / pairs;
        const sx = (1 - t) * (1 - t) * 0 + 2 * (1 - t) * t * 38 + t * t * -14;
        const sy = (1 - t) * (1 - t) * 0 + 2 * (1 - t) * t * (-len * 0.48) + t * t * -len;
        const leafLen = Math.sin(t * Math.PI) * 215 + 24;
        const leafW = Math.max(9, leafLen * 0.145);

        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(side * (1.16 - t * 0.34));
          const alpha = 0.62 + (1 - Math.abs(t - 0.5)) * 0.34;
          const lGrad = ctx.createLinearGradient(0, 0, 0, -leafLen);
          lGrad.addColorStop(0, `rgba(18, 28, 38, ${alpha})`);
          lGrad.addColorStop(0.65, `rgba(42, 54, 68, ${alpha * 0.85})`);
          lGrad.addColorStop(1, `rgba(90, 102, 114, ${alpha * 0.48})`);
          ctx.fillStyle = lGrad;

          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(-leafW, -leafLen * 0.35, -leafW * 0.85, -leafLen * 0.78, 0, -leafLen);
          ctx.bezierCurveTo(leafW * 0.85, -leafLen * 0.78, leafW, -leafLen * 0.35, 0, 0);
          ctx.fill();

          // Fine central midrib highlight
          ctx.strokeStyle = "rgba(255,255,255,0.22)";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(0, -4);
          ctx.lineTo(0, -leafLen * 0.86);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    drawFern(w * 0.48, h * 0.91, 1140, -0.08, 1.0);
    drawFern(w * 0.31, h * 0.93, 740, -0.36, 0.72);
    drawFern(w * 0.73, h * 0.92, 620, 0.32, 0.64);

    // Subtle botanical label
    ctx.fillStyle = "rgba(35, 42, 52, 0.72)";
    ctx.font = 'italic 28px Georgia, "Times New Roman", serif';
    ctx.textAlign = "right";
    ctx.fillText("Dryopteris filix-mas · Beispielmotiv", w - 72, h - 68);

    state.sourceCanvas = canvas;
    state.sourceName = "Beispiel_Farn.png";
    state.sourceStem = "Beispiel_Farn";
    state.sourceWidth = w;
    state.sourceHeight = h;
    state.sourceBitDepth = "8-Bit (Demo)";
    state.rotation = 0;

    els.uploadStage.hidden = true;
    els.editorLayout.hidden = false;
    els.inpExportName.value = `negativ_${state.sourceStem}`;
    els.inpLabelText.value = `DEMO · ${new Date().toISOString().slice(0, 10)} · K ${state.settings.contrast.toFixed(2)}`;
    state.print.labelText = els.inpLabelText.value;

    rebuildPreviewBase();
    syncControlsToUI();
    renderPreview();
    showToast("Beispielmotiv geladen — Regler & Blau-Vorschau testen!");
  }

  /* -------------------------------------------------------------------
     Geometric Orientation & Preview Canvas Prep
     ------------------------------------------------------------------- */
  function drawOriented(src, dst, maxDim = 0) {
    const rot = ((state.rotation % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    let ow = swap ? src.height : src.width;
    let oh = swap ? src.width : src.height;

    if (maxDim > 0 && Math.max(ow, oh) > maxDim) {
      const s = maxDim / Math.max(ow, oh);
      ow = Math.max(1, Math.round(ow * s));
      oh = Math.max(1, Math.round(oh * s));
    }

    dst.width = ow;
    dst.height = oh;
    const ctx = dst.getContext("2d", { willReadFrequently: true });
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.translate(ow / 2, oh / 2);
    if (state.settings.mirrorX || state.settings.mirrorY) {
      ctx.scale(state.settings.mirrorX ? -1 : 1, state.settings.mirrorY ? -1 : 1);
    }
    ctx.rotate((rot * Math.PI) / 180);
    if (swap) {
      ctx.drawImage(src, -oh / 2, -ow / 2, oh, ow);
    } else {
      ctx.drawImage(src, -ow / 2, -oh / 2, ow, oh);
    }
    ctx.restore();
    return { width: ow, height: oh };
  }

  function rebuildPreviewBase() {
    if (!state.sourceCanvas) return;
    const base = document.createElement("canvas");
    const rot = ((state.rotation % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    let ow = swap ? state.sourceCanvas.height : state.sourceCanvas.width;
    let oh = swap ? state.sourceCanvas.width : state.sourceCanvas.height;
    if (Math.max(ow, oh) > MAX_PREVIEW_DIM) {
      const s = MAX_PREVIEW_DIM / Math.max(ow, oh);
      ow = Math.max(1, Math.round(ow * s));
      oh = Math.max(1, Math.round(oh * s));
    }
    base.width = ow;
    base.height = oh;
    const ctx = base.getContext("2d", { willReadFrequently: true });
    ctx.save();
    ctx.imageSmoothingQuality = "high";
    ctx.translate(ow / 2, oh / 2);
    ctx.rotate((rot * Math.PI) / 180);
    if (swap) {
      ctx.drawImage(state.sourceCanvas, -oh / 2, -ow / 2, oh, ow);
    } else {
      ctx.drawImage(state.sourceCanvas, -ow / 2, -oh / 2, ow, oh);
    }
    ctx.restore();
    state.previewBaseCanvas = base;
  }

  /* -------------------------------------------------------------------
     Core Cyanotype Foil Pixel Pipeline
     Matches kunstArchiv server/processors.py:process_cyanotypie_foil
     ------------------------------------------------------------------- */
  function buildGrayscaleLUT(meanVal, s) {
    const lut = new Uint8ClampedArray(256);
    const bp = (s.blackPoint / 100) * 255;
    const wp = Math.max(bp + 1, (s.whitePoint / 100) * 255);
    const invGamma = 1 / Math.max(0.1, s.gamma);

    for (let i = 0; i < 256; i++) {
      // 1. Invert (negative)
      let v = s.invert ? 255 - i : i;

      // 2. Contrast (Pillow ImageEnhance.Contrast blends toward image mean!)
      v = meanVal + (v - meanVal) * s.contrast;

      // 3. Brightness offset
      v += s.brightness;

      // 4. Black/White point levels
      v = ((v - bp) * 255) / (wp - bp);

      // 5. Gamma
      v = Math.max(0, Math.min(255, v));
      v = Math.pow(v / 255, invGamma) * 255;

      // 6. Optional gentle UV S-curve for digital negatives
      if (s.sCurve) {
        const x = v / 255;
        const smooth = x * x * (3 - 2 * x);
        v = (x * 0.42 + smooth * 0.58) * 255;
      }

      lut[i] = clamp255(Math.round(v));
    }
    return lut;
  }

  function applySharpen(gray, w, h, strength) {
    if (strength <= 0) return gray;
    const amount = strength === 1 ? 0.35 : 0.72;
    const out = new Uint8ClampedArray(gray.length);
    for (let y = 0; y < h; y++) {
      const yUp = Math.max(0, y - 1) * w;
      const yMid = y * w;
      const yDn = Math.min(h - 1, y + 1) * w;
      for (let x = 0; x < w; x++) {
        const xL = Math.max(0, x - 1);
        const xR = Math.min(w - 1, x + 1);
        const c = gray[yMid + x];
        const avg = (gray[yUp + x] + gray[yDn + x] + gray[yMid + xL] + gray[yMid + xR]) * 0.25;
        out[yMid + x] = clamp255(Math.round(c + (c - avg) * amount));
      }
    }
    return out;
  }

  /**
   * Transforms an RGBA ImageData buffer into an 8-bit grayscale foil array
   * (applying mirror inside drawOriented, or directly via mirror flags).
   */
  function processImageDataToFoil(imgData, s) {
    const { data, width, height } = imgData;
    const total = width * height;
    const rawGray = new Uint8ClampedArray(total);
    let sum = 0;

    // ITU-R 601-2 luma (exact match to Pillow Image.convert("L"))
    for (let p = 0, i = 0; p < total; p++, i += 4) {
      const l = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114 + 500) / 1000;
      const g = l | 0;
      rawGray[p] = g;
      sum += s.invert ? 255 - g : g;
    }

    const meanVal = total > 0 ? Math.round(sum / total) : 128;
    const lut = buildGrayscaleLUT(meanVal, s);
    let foil = new Uint8ClampedArray(total);
    for (let p = 0; p < total; p++) {
      foil[p] = lut[rawGray[p]];
    }

    if (s.sharpen > 0) {
      foil = applySharpen(foil, width, height, s.sharpen);
    }

    return { foil, width, height };
  }

  function foilToImageData(foil, width, height, asCyanotype = false) {
    const out = new ImageData(width, height);
    const d = out.data;
    const tone = CYANO_TONES[state.tone] || CYANO_TONES.prussian;

    if (!asCyanotype) {
      for (let p = 0, i = 0; p < foil.length; p++, i += 4) {
        const v = foil[p];
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    } else {
      // Simulate contact printing: bright negative area = UV passes = Prussian Blue
      const pr = tone.paper[0];
      const pg = tone.paper[1];
      const pb = tone.paper[2];
      const ir = tone.ink[0];
      const ig = tone.ink[1];
      const ib = tone.ink[2];

      for (let p = 0, i = 0; p < foil.length; p++, i += 4) {
        const uv = foil[p] / 255;
        // Slight exponential exposure curve mimics ferric ammonium citrate response
        const density = Math.pow(uv, 0.92);
        d[i] = Math.round(pr + (ir - pr) * density);
        d[i + 1] = Math.round(pg + (ig - pg) * density);
        d[i + 2] = Math.round(pb + (ib - pb) * density);
        d[i + 3] = 255;
      }
    }
    return out;
  }

  /* -------------------------------------------------------------------
     Print Sheet Composition (Optional Border, Crop Marks, Step Wedge, Label)
     ------------------------------------------------------------------- */
  function computeSheetLayout(imgW, imgH, printCfg) {
    const dpi = Number(printCfg.dpi) || 300;
    const pxPerMm = dpi / 25.4;
    const borderMm = Math.max(0, Math.min(30, Number(printCfg.borderMm) || 0));
    const hasExtra = printCfg.cropMarks || printCfg.stepWedge || printCfg.showLabel;
    const minBorderPx = hasExtra ? Math.max(Math.round(8 * pxPerMm), Math.round(Math.min(imgW, imgH) * 0.045)) : 0;
    const borderPx = Math.max(Math.round(borderMm * pxPerMm), minBorderPx);
    const extraBottomPx = printCfg.stepWedge || printCfg.showLabel ? Math.max(Math.round(6 * pxPerMm), Math.round(Math.min(imgW, imgH) * 0.035)) : 0;

    return {
      dpi,
      pxPerMm,
      borderPx,
      extraBottomPx,
      totalW: imgW + borderPx * 2,
      totalH: imgH + borderPx * 2 + extraBottomPx,
    };
  }

  function composeSheetCanvas(foilCanvas, printCfg, labelOverride = null) {
    const layout = computeSheetLayout(foilCanvas.width, foilCanvas.height, printCfg);
    if (layout.borderPx === 0 && layout.extraBottomPx === 0) {
      return { canvas: foilCanvas, layout };
    }

    const out = document.createElement("canvas");
    out.width = layout.totalW;
    out.height = layout.totalH;
    const ctx = out.getContext("2d");

    // Clean transparent-film white background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);

    const x0 = layout.borderPx;
    const y0 = layout.borderPx;
    const iw = foilCanvas.width;
    const ih = foilCanvas.height;
    ctx.drawImage(foilCanvas, x0, y0);

    // Optional registration / crop marks
    if (printCfg.cropMarks) {
      const len = Math.max(12, Math.min(layout.borderPx * 0.65, 90));
      const gap = Math.max(4, Math.round(layout.borderPx * 0.14));
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = Math.max(1, Math.round(layout.pxPerMm * 0.18));
      ctx.beginPath();
      // Top-left
      ctx.moveTo(x0 - gap - len, y0);
      ctx.lineTo(x0 - gap, y0);
      ctx.moveTo(x0, y0 - gap - len);
      ctx.lineTo(x0, y0 - gap);
      // Top-right
      ctx.moveTo(x0 + iw + gap, y0);
      ctx.lineTo(x0 + iw + gap + len, y0);
      ctx.moveTo(x0 + iw, y0 - gap - len);
      ctx.lineTo(x0 + iw, y0 - gap);
      // Bottom-left
      ctx.moveTo(x0 - gap - len, y0 + ih);
      ctx.lineTo(x0 - gap, y0 + ih);
      ctx.moveTo(x0, y0 + ih + gap);
      ctx.lineTo(x0, y0 + ih + gap + len);
      // Bottom-right
      ctx.moveTo(x0 + iw + gap, y0 + ih);
      ctx.lineTo(x0 + iw + gap + len, y0 + ih);
      ctx.moveTo(x0 + iw, y0 + ih + gap);
      ctx.lineTo(x0 + iw, y0 + ih + gap + len);
      ctx.stroke();

      // Subtle crosshair registration marks centered horizontally (skip bottom center if wedge/label fills footer)
      const midX = x0 + iw / 2;
      const r = Math.max(5, Math.min(layout.borderPx * 0.22, 18));
      const centersY = [y0 * 0.5];
      if (!printCfg.stepWedge && !printCfg.showLabel) {
        centersY.push(y0 + ih + layout.borderPx * 0.5);
      } else {
        centersY.push(out.height - Math.max(r + 6, Math.round(layout.borderPx * 0.32)));
      }
      for (const cy of centersY) {
        if (cy < r + 2 || cy > out.height - r - 2) continue;
        ctx.beginPath();
        ctx.arc(midX, cy, r, 0, Math.PI * 2);
        ctx.moveTo(midX - r * 1.5, cy);
        ctx.lineTo(midX + r * 1.5, cy);
        ctx.moveTo(midX, cy - r * 1.5);
        ctx.lineTo(midX, cy + r * 1.5);
        ctx.stroke();
      }
    }

    const footerInsetX = printCfg.cropMarks ? Math.max(16, Math.round(layout.pxPerMm * 2.5)) : 0;
    const footerW = Math.max(40, iw - footerInsetX * 2);
    const footerY = y0 + ih + Math.max(8, Math.round(layout.borderPx * 0.2));
    const wedgeH = Math.max(10, Math.round(layout.extraBottomPx * 0.42));
    const wedgeW = printCfg.stepWedge
      ? Math.min(footerW, Math.round(footerW * (printCfg.showLabel ? 0.52 : 0.68)))
      : 0;

    // Optional 11-step Stouffer-style UV exposure wedge
    if (printCfg.stepWedge) {
      const steps = 11;
      const wx = x0 + footerInsetX;
      const sw = wedgeW / steps;
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = Math.max(1, Math.round(layout.pxPerMm * 0.12));

      for (let i = 0; i < steps; i++) {
        const val = Math.round((i / (steps - 1)) * 255);
        ctx.fillStyle = `rgb(${val},${val},${val})`;
        ctx.fillRect(wx + i * sw, footerY, Math.ceil(sw), wedgeH);
      }
      ctx.strokeRect(wx, footerY, wedgeW, wedgeH);
    }

    // Optional archival note / Werk-ID in bottom margin (inset clear of crop marks & wedge)
    if (printCfg.showLabel) {
      const txt = (labelOverride !== null ? labelOverride : printCfg.labelText || "").trim();
      if (txt) {
        const gapFromWedge = printCfg.stepWedge ? Math.max(12, Math.round(layout.pxPerMm * 2)) : 0;
        const maxLabelW = Math.max(60, footerW - wedgeW - gapFromWedge);
        const fontSize = Math.max(10, Math.round(layout.extraBottomPx * 0.34));
        ctx.fillStyle = "#111111";
        ctx.font = `${fontSize}px ui-monospace, Menlo, Consolas, monospace`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        const ty = footerY + Math.round(wedgeH * 0.5);
        ctx.fillText(txt, x0 + iw - footerInsetX, ty, maxLabelW);
      }
    }

    return { canvas: out, layout };
  }

  /* -------------------------------------------------------------------
     Histogram Drawing
     ------------------------------------------------------------------- */
  function drawHistogram(foil) {
    const bins = new Uint32Array(256);
    let sum = 0;
    let maxCount = 1;
    let blackClip = 0;
    let whiteClip = 0;

    for (let i = 0; i < foil.length; i++) {
      const v = foil[i];
      bins[v]++;
      sum += v;
      if (v <= 2) blackClip++;
      if (v >= 253) whiteClip++;
    }
    for (let b = 0; b < 256; b++) {
      if (bins[b] > maxCount) maxCount = bins[b];
    }

    const hc = els.histogramCanvas;
    const ctx = hc.getContext("2d");
    const w = hc.width;
    const h = hc.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle baseline grid
    ctx.fillStyle = "#f4f7fb";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#d5e3f2";
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const gx = Math.round(w * frac) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    // Prussian blue bars
    ctx.fillStyle = "#123f72";
    const barW = w / 256;
    for (let b = 0; b < 256; b++) {
      const val = bins[b] / maxCount;
      const barH = Math.pow(val, 0.75) * (h - 6);
      if (barH > 0.3) {
        ctx.fillRect(b * barW, h - barH, Math.ceil(barW), barH);
      }
    }

    const total = Math.max(1, foil.length);
    els.histBlack.textContent = `Schwarz: ${((blackClip / total) * 100).toFixed(1)} %`;
    els.histMean.textContent = `Mitte: ${Math.round(sum / total)}`;
    els.histWhite.textContent = `Weiss: ${((whiteClip / total) * 100).toFixed(1)} %`;
  }

  /* -------------------------------------------------------------------
     Auto-Levels (2 % - 98 % percentile stretch)
     ------------------------------------------------------------------- */
  function runAutoLevels() {
    if (!state.previewBaseCanvas) return;
    const temp = document.createElement("canvas");
    temp.width = state.previewBaseCanvas.width;
    temp.height = state.previewBaseCanvas.height;
    const ctx = temp.getContext("2d");
    ctx.drawImage(state.previewBaseCanvas, 0, 0);
    const data = ctx.getImageData(0, 0, temp.width, temp.height).data;
    const total = temp.width * temp.height;
    const bins = new Uint32Array(256);

    for (let i = 0; i < data.length; i += 4) {
      let l = ((data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114 + 500) / 1000) | 0;
      if (state.settings.invert) l = 255 - l;
      bins[clamp255(l)]++;
    }

    const lowTarget = total * 0.02;
    const highTarget = total * 0.98;
    let acc = 0;
    let low = 0;
    let high = 255;
    for (let b = 0; b < 256; b++) {
      acc += bins[b];
      if (acc >= lowTarget) {
        low = b;
        break;
      }
    }
    acc = 0;
    for (let b = 255; b >= 0; b--) {
      acc += bins[b];
      if (acc >= total - highTarget) {
        high = b;
        break;
      }
    }

    state.settings.blackPoint = Math.max(0, Math.min(45, Math.round((low / 255) * 100)));
    state.settings.whitePoint = Math.max(55, Math.min(100, Math.round((high / 255) * 100)));
    state.settings.brightness = 0;
    state.activePreset = null;
    syncControlsToUI();
    renderPreview();
    showToast(`Auto-Tonwert: ${state.settings.blackPoint} % – ${state.settings.whitePoint} %`);
  }

  /* -------------------------------------------------------------------
     DIN Sheet Formats (A5 / A4 / A3) & Multi-Foil Tiling Math
     ------------------------------------------------------------------- */
  function getSheetMm(format, orientation, refW, refH) {
    const base = DIN_FORMATS[format] || DIN_FORMATS.A4;
    const isLandscape =
      orientation === "landscape"
        ? true
        : orientation === "portrait"
          ? false
          : refW > refH;
    return isLandscape ? { w: base.h, h: base.w, isLandscape: true } : { w: base.w, h: base.h, isLandscape: false };
  }

  function tileCode(col, row) {
    return `${ROW_LETTERS[row] || String(row + 1)}${col + 1}`;
  }

  function formatOverlapLabel(overlapMm) {
    const val = Math.round(overlapMm);
    if (val > 0) return `${val} mm Überlappung`;
    if (val < 0) return `${Math.abs(val)} mm Abstand (Fuge)`;
    return "Kante an Kante (0 mm)";
  }

  function getTilePlan(imgW, imgH, printCfg) {
    const cols = Math.max(1, Math.min(6, Math.round(Number(printCfg.tileCols) || 2)));
    const rows = Math.max(1, Math.min(6, Math.round(Number(printCfg.tileRows) || 2)));
    const fmt = DIN_FORMATS[printCfg.tileFormat] ? printCfg.tileFormat : "A4";
    const dpi = Number(printCfg.dpi) || 300;
    const pxPerMm = dpi / 25.4;

    // Auto orientation matches single-tile aspect to the image aspect split across cols/rows
    const cellAspectW = imgW / cols;
    const cellAspectH = imgH / rows;
    const sheetMm = getSheetMm(fmt, printCfg.orientation, cellAspectW, cellAspectH);

    const marginMm = Math.max(
      Math.max(0, Math.min(30, Number(printCfg.borderMm) || 0)),
      printCfg.tileMarks ? 8 : 0
    );
    const footerExtraMm = printCfg.tileMarks || printCfg.stepWedge || printCfg.showLabel ? 7 : 0;
    const printW = Math.max(40, sheetMm.w - marginMm * 2);
    const printH = Math.max(40, sheetMm.h - marginMm * 2 - footerExtraMm);
    const maxOverlap = Math.min(printW, printH) * 0.35;
    const overlapMm = Math.max(-50, Math.min(maxOverlap, Number(printCfg.tileOverlapMm) || 0));

    // Positive overlapMm -> tiles overlap; negative overlapMm -> gap/cutout strip between tiles
    const stepW = cols > 1 ? printW - overlapMm : printW;
    const stepH = rows > 1 ? printH - overlapMm : printH;
    const totalPrintW = printW + (cols - 1) * stepW;
    const totalPrintH = printH + (rows - 1) * stepH;

    // Fit entire artwork proportionally onto the assembled tile grid
    const imgAspect = imgW / Math.max(1, imgH);
    const gridAspect = totalPrintW / Math.max(1, totalPrintH);
    let artWmm, artHmm;
    if (imgAspect > gridAspect) {
      artWmm = totalPrintW;
      artHmm = totalPrintW / imgAspect;
    } else {
      artHmm = totalPrintH;
      artWmm = totalPrintH * imgAspect;
    }
    const artOffsetXmm = (totalPrintW - artWmm) * 0.5;
    const artOffsetYmm = (totalPrintH - artHmm) * 0.5;

    const tiles = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        tiles.push({
          index: r * cols + c,
          col: c,
          row: r,
          code: tileCode(c, r),
          xMm: c * stepW,
          yMm: r * stepH,
          wMm: printW,
          hMm: printH,
        });
      }
    }

    return {
      format: fmt,
      dpi,
      pxPerMm,
      cols,
      rows,
      count: cols * rows,
      sheetWmm: sheetMm.w,
      sheetHmm: sheetMm.h,
      isLandscape: sheetMm.isLandscape,
      marginMm,
      footerExtraMm,
      printW,
      printH,
      overlapMm,
      stepW,
      stepH,
      totalPrintW,
      totalPrintH,
      artWmm,
      artHmm,
      artOffsetXmm,
      artOffsetYmm,
      tiles,
    };
  }

  /**
   * Composes a single physical DIN A5/A4/A3 sheet containing the fitted foil image,
   * optional crop marks, 11-step UV wedge, and archival label.
   */
  function composeDinSheetCanvas(foilCanvas, printCfg, previewScale = 1) {
    const dpi = Number(printCfg.dpi) || 300;
    const pxPerMm = (dpi / 25.4) * previewScale;
    const sheetMm = getSheetMm(printCfg.format, printCfg.orientation, foilCanvas.width, foilCanvas.height);

    let outW = Math.max(1, Math.round(sheetMm.w * pxPerMm));
    let outH = Math.max(1, Math.round(sheetMm.h * pxPerMm));
    let effPxPerMm = pxPerMm;
    if (Math.max(outW, outH) > MAX_EXPORT_HARD_CAP) {
      const cap = MAX_EXPORT_HARD_CAP / Math.max(outW, outH);
      outW = Math.round(outW * cap);
      outH = Math.round(outH * cap);
      effPxPerMm *= cap;
    }

    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);

    const hasMarks = printCfg.cropMarks || printCfg.stepWedge || printCfg.showLabel;
    const borderMm = Math.max(Math.max(0, Number(printCfg.borderMm) || 0), hasMarks ? 8 : 0);
    const footerMm = printCfg.stepWedge || printCfg.showLabel ? 7 : 0;
    const borderPx = Math.round(borderMm * effPxPerMm);
    const footerPx = Math.round(footerMm * effPxPerMm);

    const availW = Math.max(10, outW - borderPx * 2);
    const availH = Math.max(10, outH - borderPx * 2 - footerPx);
    const s = Math.min(availW / foilCanvas.width, availH / foilCanvas.height);
    const drawW = Math.max(1, Math.round(foilCanvas.width * s));
    const drawH = Math.max(1, Math.round(foilCanvas.height * s));
    const x0 = Math.round((outW - drawW) * 0.5);
    const y0 = Math.round(borderPx + (availH - drawH) * 0.5);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(foilCanvas, x0, y0, drawW, drawH);

    // Optional crop marks around the image box
    if (printCfg.cropMarks) {
      const gap = Math.max(2, Math.round(1.5 * effPxPerMm));
      const len = Math.max(6, Math.min(borderPx - gap - 2, Math.round(6 * effPxPerMm)));
      if (len > 2) {
        ctx.strokeStyle = "#111111";
        ctx.lineWidth = Math.max(1, Math.round(0.2 * effPxPerMm));
        ctx.beginPath();
        // Top-left
        ctx.moveTo(x0 - gap - len, y0); ctx.lineTo(x0 - gap, y0);
        ctx.moveTo(x0, y0 - gap - len); ctx.lineTo(x0, y0 - gap);
        // Top-right
        ctx.moveTo(x0 + drawW + gap, y0); ctx.lineTo(x0 + drawW + gap + len, y0);
        ctx.moveTo(x0 + drawW, y0 - gap - len); ctx.lineTo(x0 + drawW, y0 - gap);
        // Bottom-left
        ctx.moveTo(x0 - gap - len, y0 + drawH); ctx.lineTo(x0 - gap, y0 + drawH);
        ctx.moveTo(x0, y0 + drawH + gap); ctx.lineTo(x0, y0 + drawH + gap + len);
        // Bottom-right
        ctx.moveTo(x0 + drawW + gap, y0 + drawH); ctx.lineTo(x0 + drawW + gap + len, y0 + drawH);
        ctx.moveTo(x0 + drawW, y0 + drawH + gap); ctx.lineTo(x0 + drawW, y0 + drawH + gap + len);
        ctx.stroke();
      }
    }

    // Optional 11-step wedge & archival label inside footer band
    const footerY = Math.min(outH - Math.round(4 * effPxPerMm), y0 + drawH + Math.round(2.2 * effPxPerMm));
    const insetX = printCfg.cropMarks ? Math.round(3 * effPxPerMm) : 0;
    const fW = Math.max(20, drawW - insetX * 2);
    const wedgeH = Math.max(4, Math.round(3.6 * effPxPerMm));
    const wedgeW = printCfg.stepWedge ? Math.round(fW * (printCfg.showLabel ? 0.5 : 0.68)) : 0;

    if (printCfg.stepWedge && wedgeW > 10) {
      const steps = 11;
      const sw = wedgeW / steps;
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = Math.max(0.75, 0.14 * effPxPerMm);
      for (let i = 0; i < steps; i++) {
        const val = Math.round((i / (steps - 1)) * 255);
        ctx.fillStyle = `rgb(${val},${val},${val})`;
        ctx.fillRect(x0 + insetX + i * sw, footerY, Math.ceil(sw), wedgeH);
      }
      ctx.strokeRect(x0 + insetX, footerY, wedgeW, wedgeH);
    }

    if (printCfg.showLabel) {
      const txt = (printCfg.labelText || "").trim();
      if (txt) {
        const fontSize = Math.max(7, Math.round(2.5 * effPxPerMm));
        const maxW = Math.max(30, fW - wedgeW - (printCfg.stepWedge ? Math.round(3 * effPxPerMm) : 0));
        ctx.fillStyle = "#111111";
        ctx.font = `${fontSize}px ui-monospace, Menlo, Consolas, monospace`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(txt, x0 + drawW - insetX, footerY + wedgeH * 0.5, maxW);
      }
    }

    return {
      canvas: out,
      layout: {
        dpi: Math.round(effPxPerMm * 25.4 / previewScale),
        pxPerMm: effPxPerMm / previewScale,
        totalW: Math.round(sheetMm.w * (dpi / 25.4)),
        totalH: Math.round(sheetMm.h * (dpi / 25.4)),
        sheetWmm: sheetMm.w,
        sheetHmm: sheetMm.h,
      },
    };
  }

  /**
   * Renders one single print-ready tile sheet (A5/A4/A3) with exact overlap seam,
   * dashed cut/join lines, circular registration crosshairs, and tile identifier.
   */
  function renderTileCanvas(foilCanvas, plan, tileIndex, printCfg, previewScale = 1) {
    const tile = plan.tiles[tileIndex];
    if (!tile) return null;

    let effPxPerMm = plan.pxPerMm * previewScale;
    let outW = Math.max(1, Math.round(plan.sheetWmm * effPxPerMm));
    let outH = Math.max(1, Math.round(plan.sheetHmm * effPxPerMm));
    if (Math.max(outW, outH) > MAX_EXPORT_HARD_CAP) {
      const cap = MAX_EXPORT_HARD_CAP / Math.max(outW, outH);
      outW = Math.round(outW * cap);
      outH = Math.round(outH * cap);
      effPxPerMm *= cap;
    }

    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);

    const mx = plan.marginMm * effPxPerMm;
    const my = plan.marginMm * effPxPerMm;
    const pw = plan.printW * effPxPerMm;
    const ph = plan.printH * effPxPerMm;

    // Intersect tile printable area with the placed master artwork (in mm)
    const artLeft = plan.artOffsetXmm;
    const artTop = plan.artOffsetYmm;
    const artRight = artLeft + plan.artWmm;
    const artBottom = artTop + plan.artHmm;

    const ix0 = Math.max(tile.xMm, artLeft);
    const iy0 = Math.max(tile.yMm, artTop);
    const ix1 = Math.min(tile.xMm + plan.printW, artRight);
    const iy1 = Math.min(tile.yMm + plan.printH, artBottom);

    if (ix1 > ix0 && iy1 > iy0) {
      const srcX = ((ix0 - artLeft) / plan.artWmm) * foilCanvas.width;
      const srcY = ((iy0 - artTop) / plan.artHmm) * foilCanvas.height;
      const srcW = ((ix1 - ix0) / plan.artWmm) * foilCanvas.width;
      const srcH = ((iy1 - iy0) / plan.artHmm) * foilCanvas.height;

      const dstX = mx + (ix0 - tile.xMm) * effPxPerMm;
      const dstY = my + (iy0 - tile.yMm) * effPxPerMm;
      const dstW = (ix1 - ix0) * effPxPerMm;
      const dstH = (iy1 - iy0) * effPxPerMm;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(foilCanvas, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
    }

    // Tile registration, overlap guides, and ID label
    if (printCfg.tileMarks) {
      const ov = plan.overlapMm * effPxPerMm;
      const lw = Math.max(0.75, 0.2 * effPxPerMm);
      ctx.save();
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = lw;

      // Subtle dashed border around printable area
      ctx.setLineDash([Math.max(3, 2 * effPxPerMm), Math.max(3, 2 * effPxPerMm)]);
      ctx.strokeRect(mx, my, pw, ph);

      // Overlap join lines on shared edges
      ctx.strokeStyle = "rgba(18, 63, 114, 0.78)";
      ctx.lineWidth = Math.max(0.75, 0.18 * effPxPerMm);
      if (tile.col > 0 && ov > 1) {
        ctx.beginPath();
        ctx.moveTo(mx + ov, my);
        ctx.lineTo(mx + ov, my + ph);
        ctx.stroke();
      }
      if (tile.col < plan.cols - 1 && ov > 1) {
        ctx.beginPath();
        ctx.moveTo(mx + pw - ov, my);
        ctx.lineTo(mx + pw - ov, my + ph);
        ctx.stroke();
      }
      if (tile.row > 0 && ov > 1) {
        ctx.beginPath();
        ctx.moveTo(mx, my + ov);
        ctx.lineTo(mx + pw, my + ov);
        ctx.stroke();
      }
      if (tile.row < plan.rows - 1 && ov > 1) {
        ctx.beginPath();
        ctx.moveTo(mx, my + ph - ov);
        ctx.lineTo(mx + pw, my + ph - ov);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Registration crosshairs centered on each overlap seam edge (only when overlapping)
      if (plan.overlapMm > 0) {
        const drawCross = (cx, cy) => {
          const r = Math.max(3, 1.8 * effPxPerMm);
          ctx.strokeStyle = "#111111";
          ctx.lineWidth = Math.max(0.75, 0.18 * effPxPerMm);
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.moveTo(cx - r * 1.5, cy);
          ctx.lineTo(cx + r * 1.5, cy);
          ctx.moveTo(cx, cy - r * 1.5);
          ctx.lineTo(cx, cy + r * 1.5);
          ctx.stroke();
        };
        const halfOv = ov > 2 ? ov * 0.5 : 0;
        if (tile.col > 0) drawCross(mx + halfOv, my + ph * 0.5);
        if (tile.col < plan.cols - 1) drawCross(mx + pw - halfOv, my + ph * 0.5);
        if (tile.row > 0) drawCross(mx + pw * 0.5, my + halfOv);
        if (tile.row < plan.rows - 1) drawCross(mx + pw * 0.5, my + ph - halfOv);
      }

      // Discreet header text above printable frame
      const fs = Math.max(7, Math.round(2.6 * effPxPerMm));
      ctx.fillStyle = "#111111";
      ctx.font = `bold ${fs}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(
        `KACHEL ${tile.code} (${tile.col + 1}/${plan.cols} · ${tile.row + 1}/${plan.rows})`,
        mx,
        my - Math.max(2, 1.4 * effPxPerMm)
      );
      ctx.font = `${Math.max(6, Math.round(2.1 * effPxPerMm))}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = "right";
      ctx.fillText(
        `${plan.format} · ${formatOverlapLabel(plan.overlapMm)}`,
        mx + pw,
        my - Math.max(2, 1.4 * effPxPerMm)
      );
      ctx.restore();
    }

    // Optional step wedge + Werk-ID in footer band
    const footerY = my + ph + Math.max(3, 1.8 * effPxPerMm);
    const wedgeH = Math.max(4, Math.round(3.4 * effPxPerMm));
    const wedgeW = printCfg.stepWedge ? Math.round(pw * (printCfg.showLabel ? 0.48 : 0.65)) : 0;
    if (printCfg.stepWedge && wedgeW > 12) {
      const steps = 11;
      const sw = wedgeW / steps;
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = Math.max(0.75, 0.14 * effPxPerMm);
      for (let i = 0; i < steps; i++) {
        const val = Math.round((i / (steps - 1)) * 255);
        ctx.fillStyle = `rgb(${val},${val},${val})`;
        ctx.fillRect(mx + i * sw, footerY, Math.ceil(sw), wedgeH);
      }
      ctx.strokeRect(mx, footerY, wedgeW, wedgeH);
    }
    if (printCfg.showLabel) {
      const txt = `${(printCfg.labelText || "").trim()} · ${tile.code}`.replace(/^ · /, "");
      const fs = Math.max(7, Math.round(2.3 * effPxPerMm));
      ctx.fillStyle = "#111111";
      ctx.font = `${fs}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, mx + pw, footerY + wedgeH * 0.5, Math.max(30, pw - wedgeW - 8));
    }

    return {
      canvas: out,
      tile,
      dpi: Math.round((effPxPerMm * 25.4) / previewScale),
    };
  }

  /**
   * Draws a Prussian-blue tile grid & overlap overlay onto the overview preview canvas.
   */
  function drawTileGridOverlay(targetCanvas, baseCanvas, plan) {
    const pad = 28;
    const scaleX = baseCanvas.width / Math.max(1, plan.artWmm);
    const scaleY = baseCanvas.height / Math.max(1, plan.artHmm);
    const gridW = Math.round(plan.totalPrintW * scaleX);
    const gridH = Math.round(plan.totalPrintH * scaleY);
    const artX = Math.round(plan.artOffsetXmm * scaleX) + pad;
    const artY = Math.round(plan.artOffsetYmm * scaleY) + pad;

    targetCanvas.width = gridW + pad * 2;
    targetCanvas.height = gridH + pad * 2;
    const ctx = targetCanvas.getContext("2d");

    ctx.fillStyle = "#f4f7fb";
    ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

    // Draw assembled artwork inside the tile frame
    ctx.drawImage(baseCanvas, artX, artY, baseCanvas.width, baseCanvas.height);

    // Draw overlap seam zones (positive) or omitted gap strips (negative)
    if (plan.overlapMm > 0) {
      ctx.fillStyle = "rgba(28, 91, 158, 0.22)";
      for (let c = 1; c < plan.cols; c++) {
        const ox = pad + plan.tiles[c].xMm * scaleX;
        const ow = plan.overlapMm * scaleX;
        ctx.fillRect(ox, pad, ow, gridH);
      }
      for (let r = 1; r < plan.rows; r++) {
        const oy = pad + plan.tiles[r * plan.cols].yMm * scaleY;
        const oh = plan.overlapMm * scaleY;
        ctx.fillRect(pad, oy, gridW, oh);
      }
    } else if (plan.overlapMm < 0) {
      const gapMm = Math.abs(plan.overlapMm);
      ctx.fillStyle = "rgba(244, 247, 251, 0.88)";
      for (let c = 1; c < plan.cols; c++) {
        const gx = pad + (plan.tiles[c - 1].xMm + plan.printW) * scaleX;
        const gw = gapMm * scaleX;
        ctx.fillRect(gx, pad, gw, gridH);
      }
      for (let r = 1; r < plan.rows; r++) {
        const gy = pad + (plan.tiles[(r - 1) * plan.cols].yMm + plan.printH) * scaleY;
        const gh = gapMm * scaleY;
        ctx.fillRect(pad, gy, gridW, gh);
      }
    }

    // Draw dashed tile borders and crisp A1/A2/B1/B2 badges
    const fontSize = Math.max(16, Math.round(Math.min(gridW / plan.cols, gridH / plan.rows) * 0.14));
    ctx.font = `bold ${fontSize}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (const tile of plan.tiles) {
      const tx = pad + tile.xMm * scaleX;
      const ty = pad + tile.yMm * scaleY;
      const tw = tile.wMm * scaleX;
      const th = tile.hMm * scaleY;

      ctx.save();
      ctx.strokeStyle = "#123f72";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 5]);
      ctx.strokeRect(tx, ty, tw, th);
      ctx.restore();

      // Badge centered inside each tile
      const cx = tx + tw * 0.5;
      const cy = ty + th * 0.5;
      const bw = fontSize * 2.1;
      const bh = fontSize * 1.45;
      ctx.fillStyle = "rgba(12, 43, 80, 0.86)";
      ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(tile.code, cx, cy + 1);
    }
  }

  /**
   * Builds a clean printable Prussian-blue & white assembly map PNG included in tile ZIPs.
   */
  function buildAssemblyPlanCanvas(plan, stem) {
    const w = 1200;
    const h = 920;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");

    ctx.fillStyle = "#f4f7fb";
    ctx.fillRect(0, 0, w, h);

    // Header bar
    ctx.fillStyle = "#0c2b50";
    ctx.fillRect(0, 0, w, 108);
    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 34px Georgia, "Times New Roman", serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("Cyanotypie-Folien · Klebeplan", 44, 42);
    ctx.fillStyle = "#cfe1f5";
    ctx.font = "18px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillText(
      `${stem} · ${plan.count} × DIN ${plan.format} (${plan.cols}×${plan.rows}) · ${formatOverlapLabel(plan.overlapMm)}`,
      44,
      78
    );

    // Schematic grid area
    const boxX = 80;
    const boxY = 152;
    const boxW = w - 160;
    const boxH = 560;
    const s = Math.min(boxW / plan.totalPrintW, boxH / plan.totalPrintH);
    const drawW = plan.totalPrintW * s;
    const drawH = plan.totalPrintH * s;
    const ox = boxX + (boxW - drawW) * 0.5;
    const oy = boxY + (boxH - drawH) * 0.5;

    ctx.fillStyle = plan.overlapMm < 0 ? "#f4f7fb" : "#ffffff";
    ctx.fillRect(ox, oy, drawW, drawH);

    // Art footprint (under tile frames when overlapping; split inside tiles when negative gap)
    if (plan.overlapMm >= 0) {
      ctx.fillStyle = "#e8f0f9";
      ctx.fillRect(
        ox + plan.artOffsetXmm * s,
        oy + plan.artOffsetYmm * s,
        plan.artWmm * s,
        plan.artHmm * s
      );
      if (plan.overlapMm > 0) {
        ctx.fillStyle = "rgba(28, 91, 158, 0.22)";
        for (let col = 1; col < plan.cols; col++) {
          ctx.fillRect(ox + plan.tiles[col].xMm * s, oy, plan.overlapMm * s, drawH);
        }
        for (let row = 1; row < plan.rows; row++) {
          ctx.fillRect(ox, oy + plan.tiles[row * plan.cols].yMm * s, drawW, plan.overlapMm * s);
        }
      }
    } else {
      for (const tile of plan.tiles) {
        const tx = ox + tile.xMm * s;
        const ty = oy + tile.yMm * s;
        ctx.fillStyle = "#e8f0f9";
        ctx.fillRect(tx, ty, tile.wMm * s, tile.hMm * s);
      }
    }

    // Tile borders & labels
    for (const tile of plan.tiles) {
      const tx = ox + tile.xMm * s;
      const ty = oy + tile.yMm * s;
      const tw = tile.wMm * s;
      const th = tile.hMm * s;
      ctx.strokeStyle = "#123f72";
      ctx.lineWidth = 3;
      ctx.strokeRect(tx, ty, tw, th);

      ctx.fillStyle = "#081e38";
      ctx.font = `bold ${Math.max(20, Math.min(44, Math.round(Math.min(tw, th) * 0.28)))}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tile.code, tx + tw * 0.5, ty + th * 0.5);
    }

    // Footer specs & assembly tips
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(44, 748, w - 88, 130);
    ctx.strokeStyle = "#c5d7ec";
    ctx.lineWidth = 2;
    ctx.strokeRect(44, 748, w - 88, 130);

    ctx.fillStyle = "#0c2b50";
    ctx.font = "bold 18px ui-monospace, Menlo, Consolas, monospace";
    ctx.textAlign = "left";
    ctx.fillText(
      `Gesamtmotiv: ${(plan.artWmm / 10).toFixed(1)} × ${(plan.artHmm / 10).toFixed(1)} cm  |  Einzelfolie: ${plan.sheetWmm} × ${plan.sheetHmm} mm (${plan.dpi} DPI)`,
      68,
      782
    );
    ctx.fillStyle = "#405c7c";
    ctx.font = "16px system-ui, -apple-system, sans-serif";
    ctx.fillText(
      "1. Alle Folien in 100 % Originalgrösse (ohne «An Seite anpassen») auf Transparentfolie drucken.",
      68,
      816
    );
    const step2 =
      plan.overlapMm > 0
        ? "2. Kacheln auf einem Leuchttisch anhand der Passkreuze (+) in der Überlappungszone exakt deckungsgleich ausrichten."
        : plan.overlapMm < 0
          ? `2. Kacheln mit ${Math.abs(plan.overlapMm).toFixed(0)} mm Abstand (Fuge) zueinander anordnen – der Zwischenraum wird im Motiv ausgespart.`
          : "2. Kacheln ohne Überlappung direkt Kante an Kante anordnen.";
    ctx.fillText(step2, 68, 844);

    return c;
  }

  function renderTileNavBar(plan) {
    if (!state.print.tilingEnabled || !plan) {
      els.tileNavBar.hidden = true;
      els.tileNavBar.textContent = "";
      return;
    }

    if (state.print.activeTile >= plan.count) {
      state.print.activeTile = -1;
    }

    els.tileNavBar.hidden = false;
    els.tileNavBar.textContent = "";

    const lbl = document.createElement("span");
    lbl.className = "tile-nav-label";
    lbl.textContent = `Kacheln (${plan.format}):`;
    els.tileNavBar.appendChild(lbl);

    const ovBtn = document.createElement("button");
    ovBtn.type = "button";
    ovBtn.className = `tile-chip${state.print.activeTile === -1 ? " is-active" : ""}`;
    ovBtn.textContent = "Übersicht";
    ovBtn.addEventListener("click", () => {
      state.print.activeTile = -1;
      renderPreview();
    });
    els.tileNavBar.appendChild(ovBtn);

    for (const tile of plan.tiles) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `tile-chip${state.print.activeTile === tile.index ? " is-active" : ""}`;
      b.textContent = tile.code;
      b.addEventListener("click", () => {
        state.print.activeTile = tile.index;
        renderPreview();
      });
      els.tileNavBar.appendChild(b);
    }
  }

  /* -------------------------------------------------------------------
     Preview Rendering
     ------------------------------------------------------------------- */
  function scheduleRender() {
    clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(renderPreview, 24);
  }

  function renderPreview() {
    if (!state.previewBaseCanvas) return;

    const work = document.createElement("canvas");
    const { width, height } = drawOriented(state.previewBaseCanvas, work, 0);
    const ctx = work.getContext("2d", { willReadFrequently: true });
    const srcImgData = ctx.getImageData(0, 0, width, height);

    const { foil } = processImageDataToFoil(srcImgData, state.settings);
    drawHistogram(foil);

    const foilImgData = foilToImageData(foil, width, height, false);
    const cyanoImgData = foilToImageData(foil, width, height, true);

    const foilCanvas = document.createElement("canvas");
    foilCanvas.width = width;
    foilCanvas.height = height;
    foilCanvas.getContext("2d").putImageData(foilImgData, 0, 0);

    const mainCanvas = els.previewCanvas;
    const compareCanvas = els.compareCanvas;

    const { w: targetW, h: targetH } = getTargetExportSize();
    const plan = state.print.tilingEnabled
      ? getTilePlan(targetW || width, targetH || height, state.print)
      : null;
    renderTileNavBar(plan);

    if (state.viewMode === "foil") {
      if (state.print.tilingEnabled && plan) {
        if (state.print.activeTile >= 0 && state.print.activeTile < plan.count) {
          // Single print-ready tile preview (scaled down for snappy UI)
          const previewScale = Math.min(1, 1100 / (Math.max(plan.sheetWmm, plan.sheetHmm) * plan.pxPerMm));
          const rendered = renderTileCanvas(foilCanvas, plan, state.print.activeTile, state.print, previewScale);
          mainCanvas.width = rendered.canvas.width;
          mainCanvas.height = rendered.canvas.height;
          mainCanvas.getContext("2d").drawImage(rendered.canvas, 0, 0);
        } else {
          drawTileGridOverlay(mainCanvas, foilCanvas, plan);
        }
      } else if (state.print.format !== "free") {
        const sheetMm = getSheetMm(state.print.format, state.print.orientation, foilCanvas.width, foilCanvas.height);
        const rawMax = Math.max(sheetMm.w, sheetMm.h) * (state.print.dpi / 25.4);
        const previewScale = Math.min(1, 1100 / Math.max(1, rawMax));
        const sheet = composeDinSheetCanvas(foilCanvas, state.print, previewScale);
        mainCanvas.width = sheet.canvas.width;
        mainCanvas.height = sheet.canvas.height;
        mainCanvas.getContext("2d").drawImage(sheet.canvas, 0, 0);
      } else {
        const sheet = composeSheetCanvas(foilCanvas, state.print);
        mainCanvas.width = sheet.canvas.width;
        mainCanvas.height = sheet.canvas.height;
        mainCanvas.getContext("2d").drawImage(sheet.canvas, 0, 0);
      }
      setCompareVisible(false);
    } else if (state.viewMode === "cyano") {
      const cyanoCanvas = document.createElement("canvas");
      cyanoCanvas.width = width;
      cyanoCanvas.height = height;
      cyanoCanvas.getContext("2d").putImageData(cyanoImgData, 0, 0);
      if (state.print.tilingEnabled && plan && state.print.activeTile === -1) {
        drawTileGridOverlay(mainCanvas, cyanoCanvas, plan);
      } else {
        mainCanvas.width = width;
        mainCanvas.height = height;
        mainCanvas.getContext("2d").drawImage(cyanoCanvas, 0, 0);
      }
      setCompareVisible(false);
    } else if (state.viewMode === "original") {
      mainCanvas.width = width;
      mainCanvas.height = height;
      mainCanvas.getContext("2d").putImageData(srcImgData, 0, 0);
      setCompareVisible(false);
    } else if (state.viewMode === "compare") {
      mainCanvas.width = width;
      mainCanvas.height = height;
      mainCanvas.getContext("2d").putImageData(foilImgData, 0, 0);

      compareCanvas.width = width;
      compareCanvas.height = height;
      compareCanvas.getContext("2d").putImageData(srcImgData, 0, 0);
      setCompareVisible(true);
      updateCompareClip();
    }

    updateMetadataBar(plan);
  }

  function setCompareVisible(show) {
    els.compareLayer.hidden = !show;
    els.compareHandle.hidden = !show;
    els.compareTagLeft.hidden = !show;
    els.compareTagRight.hidden = !show;
  }

  function updateCompareClip() {
    const pct = Math.max(0, Math.min(100, state.comparePos * 100));
    els.compareLayer.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    els.compareHandle.style.left = `${pct}%`;
    els.compareHandle.setAttribute("aria-valuenow", String(Math.round(pct)));
  }

  function getTargetExportSize() {
    if (!state.sourceCanvas) return { w: 0, h: 0 };
    const rot = ((state.rotation % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270;
    let w = swap ? state.sourceHeight : state.sourceWidth;
    let h = swap ? state.sourceWidth : state.sourceHeight;
    const maxDim = Number(state.print.maxDim) || 0;
    if (maxDim > 0 && Math.max(w, h) > maxDim) {
      const s = maxDim / Math.max(w, h);
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }
    return { w, h };
  }

  function updateMetadataBar(tilePlan = null) {
    const { w, h } = getTargetExportSize();
    els.statusFilename.textContent = state.sourceName || "—";
    els.statusBitdepth.textContent = state.sourceBitDepth;

    const orientFlags = [];
    if (state.settings.invert) orientFlags.push("Negativ");
    else orientFlags.push("Positiv");
    if (state.settings.mirrorX) orientFlags.push("gespiegelt ↔");
    if (state.settings.mirrorY) orientFlags.push("gespiegelt ↕");
    els.statusOrientation.textContent = orientFlags.join(" · ");

    if (state.print.tilingEnabled) {
      const plan = tilePlan || getTilePlan(Math.max(1, w), Math.max(1, h), state.print);
      const tilePxW = Math.round(plan.sheetWmm * plan.pxPerMm);
      const tilePxH = Math.round(plan.sheetHmm * plan.pxPerMm);
      const activeIdx = state.print.activeTile >= 0 ? state.print.activeTile : 0;
      const activeCode = plan.tiles[activeIdx]?.code || "A1";

      els.valFormatDims.textContent = `${plan.count}× ${plan.format}`;
      els.statusDimensions.textContent = `${tilePxW} × ${tilePxH} px / Kachel`;
      els.statusPrintSize.textContent = `${(plan.artWmm / 10).toFixed(1)} × ${(plan.artHmm / 10).toFixed(1)} cm gesamt`;
      els.printSummary.textContent =
        `Gesamtmotiv: ${(plan.artWmm / 10).toFixed(1)} × ${(plan.artHmm / 10).toFixed(1)} cm auf ` +
        `${plan.count} × DIN ${plan.format} (${plan.cols}×${plan.rows}, ${formatOverlapLabel(plan.overlapMm)}) · ${plan.dpi} DPI`;
      els.btnDownloadZip.textContent = `↓ Alle ${plan.count} Kacheln (ZIP)`;
      els.btnDownloadActiveTile.textContent = `↓ Kachel ${activeCode} herunterladen`;
      return;
    }

    if (state.print.format !== "free") {
      const sheetMm = getSheetMm(state.print.format, state.print.orientation, w, h);
      const pxPerMm = (Number(state.print.dpi) || 300) / 25.4;
      const sw = Math.round(sheetMm.w * pxPerMm);
      const sh = Math.round(sheetMm.h * pxPerMm);
      els.valFormatDims.textContent = `${sheetMm.w}×${sheetMm.h} mm`;
      els.statusDimensions.textContent = `${sw} × ${sh} px`;
      els.statusPrintSize.textContent = `DIN ${state.print.format} (${sheetMm.w}×${sheetMm.h} mm) @ ${state.print.dpi} DPI`;
      els.printSummary.textContent =
        `Feste Folie: DIN ${state.print.format} ${sheetMm.isLandscape ? "Quer" : "Hoch"} (${sheetMm.w} × ${sheetMm.h} mm) · ${state.print.dpi} DPI`;
      return;
    }

    els.valFormatDims.textContent = "Frei";
    const layout = computeSheetLayout(w, h, state.print);
    const mmW = (layout.totalW / layout.pxPerMm).toFixed(0);
    const mmH = (layout.totalH / layout.pxPerMm).toFixed(0);
    els.statusDimensions.textContent = `${layout.totalW} × ${layout.totalH} px`;
    els.statusPrintSize.textContent = `${mmW} × ${mmH} mm @ ${layout.dpi} DPI`;

    const imgMmW = (w / layout.pxPerMm).toFixed(1);
    const imgMmH = (h / layout.pxPerMm).toFixed(1);
    let fitHint = "Freies Format";
    const maxMm = Math.max(layout.totalW, layout.totalH) / layout.pxPerMm;
    const minMm = Math.min(layout.totalW, layout.totalH) / layout.pxPerMm;
    if (minMm <= 148 && maxMm <= 210) fitHint = "Passt auf DIN A5";
    else if (minMm <= 210 && maxMm <= 297) fitHint = "Passt auf DIN A4";
    else if (minMm <= 297 && maxMm <= 420) fitHint = "Passt auf DIN A3";
    else fitHint = "Über DIN A3 (Kacheln aktivieren!)";

    els.printSummary.textContent =
      `Motiv: ${imgMmW} × ${imgMmH} mm · Bogen: ${mmW} × ${mmH} mm · ${fitHint}`;
  }

  /* -------------------------------------------------------------------
     Full-Resolution Export (PNG / JPEG / 8-Bit Grayscale TIFF / Tile ZIP)
     ------------------------------------------------------------------- */
  async function renderFullResFoilOnly() {
    if (!state.sourceCanvas) throw new Error("Kein Bild geladen.");
    const maxDim = Number(state.print.maxDim) || 0;
    const oriented = document.createElement("canvas");
    const { width, height } = drawOriented(state.sourceCanvas, oriented, maxDim);
    const octx = oriented.getContext("2d", { willReadFrequently: true });
    const srcData = octx.getImageData(0, 0, width, height);

    const { foil } = processImageDataToFoil(srcData, state.settings);
    const foilCanvas = document.createElement("canvas");
    foilCanvas.width = width;
    foilCanvas.height = height;
    foilCanvas.getContext("2d").putImageData(foilToImageData(foil, width, height, false), 0, 0);
    return foilCanvas;
  }

  async function renderFullResFoilCanvas() {
    const foilCanvas = await renderFullResFoilOnly();
    if (state.print.format !== "free" && !state.print.tilingEnabled) {
      return composeDinSheetCanvas(foilCanvas, state.print, 1);
    }
    const sheet = composeSheetCanvas(foilCanvas, state.print);
    return { canvas: sheet.canvas, layout: sheet.layout };
  }

  async function encodeCanvasToFormat(canvas, format, dpi, stem) {
    if (format === "tiff") {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const gray = new Uint8ClampedArray(canvas.width * canvas.height);
      for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
        gray[p] = data[i];
      }
      const blob = window.CyanoExport.encodeGrayscaleTiff(gray, canvas.width, canvas.height, dpi);
      return { blob, filename: `${stem}.tif`, mimeType: "image/tiff" };
    }

    if (format === "jpg") {
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.95)
      );
      if (!blob) throw new Error("JPEG-Export fehlgeschlagen.");
      return { blob, filename: `${stem}.jpg`, mimeType: "image/jpeg" };
    }

    const rawPng = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!rawPng) throw new Error("PNG-Export fehlgeschlagen.");
    const blob = await window.CyanoExport.setPngDpi(rawPng, dpi);
    return { blob, filename: `${stem}.png`, mimeType: "image/png" };
  }

  async function buildExportBlob(format) {
    const { canvas, layout } = await renderFullResFoilCanvas();
    const stem = sanitizeStem(els.inpExportName.value || `negativ_${state.sourceStem}`);
    return encodeCanvasToFormat(canvas, format, layout.dpi, stem);
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function handleExport(format) {
    if (!state.sourceCanvas) return;
    setLoading(true, `${format.toUpperCase()}-Folie wird in voller Auflösung erzeugt…`);
    try {
      const { blob, filename } = await buildExportBlob(format);
      triggerDownload(blob, filename);
      const mb = (blob.size / (1024 * 1024)).toFixed(2);
      showToast(`Heruntergeladen: ${filename} (${mb} MB)`);
    } catch (err) {
      showToast(`Export fehlgeschlagen: ${err.message}`, true, 5000);
    } finally {
      setLoading(false);
    }
  }

  async function handleExportActiveTile() {
    if (!state.sourceCanvas) return;
    const format = els.selExportFmt.value || "png";
    const stem = sanitizeStem(els.inpExportName.value || `negativ_${state.sourceStem}`);
    setLoading(true, "Einzelkachel wird in voller Auflösung erzeugt…");
    try {
      const foilCanvas = await renderFullResFoilOnly();
      const plan = getTilePlan(foilCanvas.width, foilCanvas.height, state.print);
      const idx = state.print.activeTile >= 0 && state.print.activeTile < plan.count ? state.print.activeTile : 0;
      const rendered = renderTileCanvas(foilCanvas, plan, idx, state.print, 1);
      const tileStem = `${stem}_${rendered.tile.code}_${plan.format}`;
      const { blob, filename } = await encodeCanvasToFormat(rendered.canvas, format, rendered.dpi, tileStem);
      triggerDownload(blob, filename);
      const mb = (blob.size / (1024 * 1024)).toFixed(2);
      showToast(`Heruntergeladen: ${filename} (${mb} MB)`);
    } catch (err) {
      showToast(`Kachel-Export fehlgeschlagen: ${err.message}`, true, 5000);
    } finally {
      setLoading(false);
    }
  }

  async function handleExportTileZip() {
    if (!state.sourceCanvas) return;
    const format = els.selExportFmt.value || "png";
    const stem = sanitizeStem(els.inpExportName.value || `negativ_${state.sourceStem}`);
    setLoading(true, "Kacheln und Klebeplan werden gepackt…");
    try {
      const foilCanvas = await renderFullResFoilOnly();
      const plan = getTilePlan(foilCanvas.width, foilCanvas.height, state.print);
      const zipEntries = [];

      // 1. Assembly map (Klebeplan)
      const planCanvas = buildAssemblyPlanCanvas(plan, stem);
      const planPng = await new Promise((resolve) => planCanvas.toBlob(resolve, "image/png"));
      zipEntries.push({
        name: `00_KLEBEPLAN_${stem}.png`,
        data: await planPng.arrayBuffer(),
      });

      // 2. Every tile sheet at exact print DPI
      for (const tile of plan.tiles) {
        setLoading(true, `Erzeuge Kachel ${tile.code} (${tile.index + 1}/${plan.count})…`);
        const rendered = renderTileCanvas(foilCanvas, plan, tile.index, state.print, 1);
        const tileStem = `${stem}_${tile.code}_${plan.format}`;
        const { blob, filename } = await encodeCanvasToFormat(rendered.canvas, format, rendered.dpi, tileStem);
        zipEntries.push({
          name: filename,
          data: await blob.arrayBuffer(),
        });
      }

      const zipBlob = window.CyanoExport.createZipBlob(zipEntries);
      const zipName = `${stem}_kacheln_${plan.format}_${plan.cols}x${plan.rows}.zip`;
      triggerDownload(zipBlob, zipName);
      const mb = (zipBlob.size / (1024 * 1024)).toFixed(2);
      showToast(`ZIP gespeichert: ${zipName} (${plan.count} Folien + Klebeplan, ${mb} MB)`);
    } catch (err) {
      showToast(`ZIP-Export fehlgeschlagen: ${err.message}`, true, 5000);
    } finally {
      setLoading(false);
    }
  }

  /* -------------------------------------------------------------------
     kunstArchiv Single-Source Bridge (postMessage)
     ------------------------------------------------------------------- */
  function initEmbedBridge() {
    if (!state.embed.active) return;
    document.body.classList.add("is-embed");
    els.embedBanner.hidden = false;
    els.saveArchiveBox.hidden = false;
    if (state.embed.artworkCode) {
      els.embedWorkCode.textContent = state.embed.artworkCode;
      els.embedWorkCode.hidden = false;
    }

    window.addEventListener("message", async (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (event.source !== window.parent && event.source !== window.opener) return;

      if (msg.type === "cyanotype:load" && msg.buffer) {
        state.embed.parentOrigin = event.origin;
        state.embed.sourceTarget = event.source;
        if (msg.artworkCode) {
          state.embed.artworkCode = String(msg.artworkCode);
          els.embedWorkCode.textContent = state.embed.artworkCode;
          els.embedWorkCode.hidden = false;
        }
        if (msg.relDir) {
          state.embed.relDir = String(msg.relDir);
        }
        els.embedStatusText.textContent = `Vorlage geladen (${msg.filename || "Bild"}).`;
        await loadFromBuffer(msg.buffer, msg.filename || "vorlage.png", msg.mimeType || "image/png");
      } else if (msg.type === "cyanotype:saved") {
        els.btnSaveArchive.disabled = false;
        els.btnSaveArchive.textContent = "In kunstArchiv speichern (05_Folien/)";
        if (msg.ok) {
          els.embedStatusText.textContent = `Gespeichert: ${msg.savedPath || "05_Folien/"}`;
          showToast(`Im kunstArchiv gespeichert: ${msg.savedPath || "05_Folien/"}`);
        } else {
          showToast(`Speichern fehlgeschlagen: ${msg.error || "Unbekannter Fehler"}`, true, 5000);
        }
      }
    });

    // Notify host that the editor is ready to receive an artwork buffer
    const host = window.parent !== window ? window.parent : window.opener;
    if (host) {
      host.postMessage({ type: "cyanotype:ready" }, "*");
    }
  }

  async function saveToKunstArchiv() {
    if (!state.sourceCanvas || !state.embed.sourceTarget || !state.embed.parentOrigin) {
      showToast("Keine aktive Verbindung zu kunstArchiv.", true);
      return;
    }
    els.btnSaveArchive.disabled = true;
    els.btnSaveArchive.textContent = "Speichert in 05_Folien/…";
    setLoading(true, "Folie wird für kunstArchiv erzeugt…");

    try {
      const { blob, filename, mimeType } = await buildExportBlob("png");
      const buffer = await blob.arrayBuffer();
      state.embed.sourceTarget.postMessage(
        {
          type: "cyanotype:save",
          filename,
          mimeType,
          buffer,
          artworkCode: state.embed.artworkCode,
          relDir: state.embed.relDir,
          params: { ...state.settings, rotation: state.rotation, dpi: state.print.dpi },
        },
        state.embed.parentOrigin,
        [buffer]
      );
    } catch (err) {
      els.btnSaveArchive.disabled = false;
      els.btnSaveArchive.textContent = "In kunstArchiv speichern (05_Folien/)";
      showToast(`Export fehlgeschlagen: ${err.message}`, true, 5000);
    } finally {
      setLoading(false);
    }
  }

  /* -------------------------------------------------------------------
     UI Sync & Event Wiring
     ------------------------------------------------------------------- */
  function syncControlsToUI() {
    const s = state.settings;
    els.btnInvert.classList.toggle("is-active", s.invert);
    els.btnInvert.setAttribute("aria-pressed", String(s.invert));

    els.btnMirrorX.classList.toggle("is-active", s.mirrorX);
    els.btnMirrorX.setAttribute("aria-pressed", String(s.mirrorX));

    els.btnMirrorY.classList.toggle("is-active", s.mirrorY);
    els.btnMirrorY.setAttribute("aria-pressed", String(s.mirrorY));

    els.btnSCurve.classList.toggle("is-active", s.sCurve);
    els.btnSCurve.setAttribute("aria-pressed", String(s.sCurve));

    els.rngContrast.value = String(s.contrast);
    els.valContrast.textContent = s.contrast.toFixed(2);

    els.rngBrightness.value = String(s.brightness);
    els.valBrightness.textContent = s.brightness > 0 ? `+${s.brightness}` : String(s.brightness);

    els.rngGamma.value = String(s.gamma);
    els.valGamma.textContent = s.gamma.toFixed(2);

    els.rngBlack.value = String(s.blackPoint);
    els.valBlack.textContent = `${s.blackPoint} %`;

    els.rngWhite.value = String(s.whitePoint);
    els.valWhite.textContent = `${s.whitePoint} %`;

    els.rngSharpen.value = String(s.sharpen);
    els.valSharpen.textContent = s.sharpen === 0 ? "Aus" : s.sharpen === 1 ? "Leicht" : "Mittel";

    els.presetGrid.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.preset === state.activePreset);
    });
  }

  function applyPreset(key) {
    const p = PRESETS[key];
    if (!p) return;
    state.settings = { ...p };
    state.activePreset = key;
    syncControlsToUI();
    renderPreview();
  }

  function bindEvents() {
    // Upload controls
    els.btnPickFile.addEventListener("click", (e) => {
      e.stopPropagation();
      els.fileInput.click();
    });
    els.btnTakePhoto.addEventListener("click", (e) => {
      e.stopPropagation();
      els.cameraInput.click();
    });
    els.btnLoadSample.addEventListener("click", (e) => {
      e.stopPropagation();
      loadSampleArtwork();
    });
    els.dropzone.addEventListener("click", () => els.fileInput.click());
    els.dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        els.fileInput.click();
      }
    });

    els.fileInput.addEventListener("change", () => {
      handleFileSelection(els.fileInput.files?.[0]);
      els.fileInput.value = "";
    });
    els.cameraInput.addEventListener("change", () => {
      handleFileSelection(els.cameraInput.files?.[0]);
      els.cameraInput.value = "";
    });

    // Global drag & drop (works both on empty state and while editing)
    ["dragenter", "dragover"].forEach((evt) => {
      window.addEventListener(evt, (e) => {
        e.preventDefault();
        els.dropzone.classList.add("is-dragover");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      window.addEventListener(evt, (e) => {
        e.preventDefault();
        els.dropzone.classList.remove("is-dragover");
      });
    });
    window.addEventListener("drop", (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFileSelection(file);
    });

    // View mode tabs
    document.querySelectorAll(".seg-btn[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.viewMode = btn.dataset.view;
        document.querySelectorAll(".seg-btn[data-view]").forEach((b) => {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-selected", String(active));
        });
        renderPreview();
      });
    });

    // Mat background dots
    document.querySelectorAll(".mat-dot[data-mat]").forEach((dot) => {
      dot.addEventListener("click", () => {
        state.mat = dot.dataset.mat;
        els.stageViewport.classList.toggle("mat-dark", state.mat === "dark");
        els.stageViewport.classList.toggle("mat-white", state.mat === "white");
        document.querySelectorAll(".mat-dot").forEach((d) =>
          d.classList.toggle("is-active", d === dot)
        );
      });
    });

    // Compare split slider drag
    let draggingCompare = false;
    function moveCompare(clientX) {
      const rect = els.canvasFrame.getBoundingClientRect();
      if (rect.width <= 0) return;
      state.comparePos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      updateCompareClip();
    }
    els.compareHandle.addEventListener("pointerdown", (e) => {
      draggingCompare = true;
      els.compareHandle.setPointerCapture(e.pointerId);
    });
    els.compareHandle.addEventListener("pointermove", (e) => {
      if (draggingCompare) moveCompare(e.clientX);
    });
    els.compareHandle.addEventListener("pointerup", () => {
      draggingCompare = false;
    });
    els.compareHandle.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        state.comparePos = Math.max(0, state.comparePos - 0.04);
        updateCompareClip();
      } else if (e.key === "ArrowRight") {
        state.comparePos = Math.min(1, state.comparePos + 0.04);
        updateCompareClip();
      }
    });

    // Reset & new image
    els.btnResetAll.addEventListener("click", () => {
      state.rotation = 0;
      rebuildPreviewBase();
      applyPreset("kunstarchiv");
      showToast("Auf kunstArchiv-Standard zurückgesetzt.");
    });
    els.btnNewImage.addEventListener("click", () => els.fileInput.click());

    // Presets
    els.presetGrid.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
    });

    // Transform toggles
    els.btnInvert.addEventListener("click", () => {
      state.settings.invert = !state.settings.invert;
      state.activePreset = null;
      syncControlsToUI();
      renderPreview();
    });
    els.btnMirrorX.addEventListener("click", () => {
      state.settings.mirrorX = !state.settings.mirrorX;
      state.activePreset = null;
      syncControlsToUI();
      renderPreview();
    });
    els.btnMirrorY.addEventListener("click", () => {
      state.settings.mirrorY = !state.settings.mirrorY;
      state.activePreset = null;
      syncControlsToUI();
      renderPreview();
    });
    els.btnSCurve.addEventListener("click", () => {
      state.settings.sCurve = !state.settings.sCurve;
      state.activePreset = null;
      syncControlsToUI();
      renderPreview();
    });
    els.btnRotateLeft.addEventListener("click", () => {
      state.rotation = (state.rotation + 270) % 360;
      rebuildPreviewBase();
      renderPreview();
    });
    els.btnRotateRight.addEventListener("click", () => {
      state.rotation = (state.rotation + 90) % 360;
      rebuildPreviewBase();
      renderPreview();
    });

    // Sliders
    const bindSlider = (el, key, formatter) => {
      el.addEventListener("input", () => {
        state.settings[key] = Number(el.value);
        state.activePreset = null;
        if (key === "blackPoint" && state.settings.blackPoint >= state.settings.whitePoint - 5) {
          state.settings.whitePoint = Math.min(100, state.settings.blackPoint + 5);
        }
        if (key === "whitePoint" && state.settings.whitePoint <= state.settings.blackPoint + 5) {
          state.settings.blackPoint = Math.max(0, state.settings.whitePoint - 5);
        }
        syncControlsToUI();
        scheduleRender();
      });
    };
    bindSlider(els.rngContrast, "contrast");
    bindSlider(els.rngBrightness, "brightness");
    bindSlider(els.rngGamma, "gamma");
    bindSlider(els.rngBlack, "blackPoint");
    bindSlider(els.rngWhite, "whitePoint");
    bindSlider(els.rngSharpen, "sharpen");

    els.btnAutoLevels.addEventListener("click", runAutoLevels);

    // Cyanotype simulation tone swatches
    els.toneRow.querySelectorAll(".tone-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tone = btn.dataset.tone;
        els.toneRow.querySelectorAll(".tone-btn").forEach((b) =>
          b.classList.toggle("is-active", b === btn)
        );
        if (state.viewMode !== "cyano") {
          document.querySelector('.seg-btn[data-view="cyano"]')?.click();
        } else {
          renderPreview();
        }
      });
    });

    // Print format (Frei / A5 / A4 / A3), orientation & tiling controls
    function syncPrintControlsUI() {
      const p = state.print;
      els.formatBtnGroup.querySelectorAll("button[data-format]").forEach((btn) => {
        const active = !p.tilingEnabled && btn.dataset.format === p.format;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      els.orientWrap.hidden = p.format === "free" && !p.tilingEnabled;
      els.orientBtnGroup.querySelectorAll("button[data-orient]").forEach((btn) => {
        const active = btn.dataset.orient === p.orientation;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      const orientNames = { auto: "Auto", portrait: "Hoch", landscape: "Quer" };
      els.valOrientLabel.textContent = orientNames[p.orientation] || "Auto";

      els.chkTileEnabled.checked = p.tilingEnabled;
      els.tileOptions.hidden = !p.tilingEnabled;
      els.selTileFormat.value = p.tileFormat;
      els.inpTileCols.value = String(p.tileCols);
      els.inpTileRows.value = String(p.tileRows);
      els.inpTileOverlap.value = String(p.tileOverlapMm);
      els.chkTileMarks.checked = p.tileMarks;

      const curGrid = `${p.tileCols}x${p.tileRows}`;
      els.tilePresetRow.querySelectorAll(".tile-chip").forEach((chip) => {
        chip.classList.toggle("is-active", chip.dataset.grid === curGrid);
      });

      els.exportSingleBox.hidden = p.tilingEnabled;
      els.exportTiledBox.hidden = !p.tilingEnabled;
    }

    els.formatBtnGroup.querySelectorAll("button[data-format]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fmt = btn.dataset.format;
        state.print.format = fmt;
        if (fmt !== "free") {
          state.print.tileFormat = fmt;
        }
        state.print.tilingEnabled = false;
        state.print.activeTile = -1;
        syncPrintControlsUI();
        renderPreview();
      });
    });

    els.orientBtnGroup.querySelectorAll("button[data-orient]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.print.orientation = btn.dataset.orient;
        syncPrintControlsUI();
        renderPreview();
      });
    });

    els.chkTileEnabled.addEventListener("change", () => {
      state.print.tilingEnabled = els.chkTileEnabled.checked;
      if (state.print.tilingEnabled) {
        if (DIN_FORMATS[state.print.format]) {
          state.print.tileFormat = state.print.format;
        }
        state.print.activeTile = -1;
      }
      syncPrintControlsUI();
      renderPreview();
    });

    els.tilePresetRow.querySelectorAll(".tile-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const [c, r] = chip.dataset.grid.split("x").map(Number);
        state.print.tileCols = c;
        state.print.tileRows = r;
        state.print.activeTile = -1;
        syncPrintControlsUI();
        renderPreview();
      });
    });

    els.inpTileCols.addEventListener("input", () => {
      state.print.tileCols = Math.max(1, Math.min(6, Math.round(Number(els.inpTileCols.value) || 1)));
      state.print.activeTile = -1;
      syncPrintControlsUI();
      scheduleRender();
    });
    els.inpTileRows.addEventListener("input", () => {
      state.print.tileRows = Math.max(1, Math.min(6, Math.round(Number(els.inpTileRows.value) || 1)));
      state.print.activeTile = -1;
      syncPrintControlsUI();
      scheduleRender();
    });
    els.inpTileOverlap.addEventListener("input", () => {
      const raw = els.inpTileOverlap.value.trim();
      if (raw === "" || raw === "-") return;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return;
      state.print.tileOverlapMm = Math.max(-50, Math.min(30, parsed));
      scheduleRender();
    });
    els.selTileFormat.addEventListener("change", () => {
      state.print.tileFormat = els.selTileFormat.value;
      state.print.format = els.selTileFormat.value;
      syncPrintControlsUI();
      renderPreview();
    });
    els.chkTileMarks.addEventListener("change", () => {
      state.print.tileMarks = els.chkTileMarks.checked;
      renderPreview();
    });

    els.selMaxDim.addEventListener("change", () => {
      state.print.maxDim = Number(els.selMaxDim.value) || 0;
      scheduleRender();
    });
    els.selDpi.addEventListener("change", () => {
      state.print.dpi = Number(els.selDpi.value) || 300;
      scheduleRender();
    });
    els.inpBorderMm.addEventListener("input", () => {
      state.print.borderMm = Math.max(0, Math.min(30, Number(els.inpBorderMm.value) || 0));
      scheduleRender();
    });
    els.chkCropMarks.addEventListener("change", () => {
      state.print.cropMarks = els.chkCropMarks.checked;
      renderPreview();
    });
    els.chkStepWedge.addEventListener("change", () => {
      state.print.stepWedge = els.chkStepWedge.checked;
      renderPreview();
    });
    els.chkLabel.addEventListener("change", () => {
      state.print.showLabel = els.chkLabel.checked;
      els.labelTextWrap.hidden = !state.print.showLabel;
      renderPreview();
    });
    els.inpLabelText.addEventListener("input", () => {
      state.print.labelText = els.inpLabelText.value;
      scheduleRender();
    });

    // Export buttons
    els.btnDownloadPng.addEventListener("click", () => handleExport("png"));
    els.btnDownloadTiff.addEventListener("click", () => handleExport("tiff"));
    els.btnDownloadJpg.addEventListener("click", () => handleExport("jpg"));
    els.btnDownloadZip.addEventListener("click", handleExportTileZip);
    els.btnDownloadActiveTile.addEventListener("click", handleExportActiveTile);
    els.btnSaveArchive.addEventListener("click", saveToKunstArchiv);

    syncPrintControlsUI();
  }

  /* -------------------------------------------------------------------
     Mobile PWA Installation & Shareable Install Link (?install=1)
     ------------------------------------------------------------------- */
  function initMobileInstall() {
    if (state.embed.active) {
      els.btnInstallApp.hidden = true;
      return;
    }

    const installUrl = `${window.location.origin}${window.location.pathname}?install=1`;
    if (els.inpInstallLink) {
      els.inpInstallLink.value = installUrl;
    }

    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    if (isStandalone) {
      els.btnInstallApp.hidden = true;
      if (els.footerInstallLink) els.footerInstallLink.hidden = true;
    }

    function openInstallModal() {
      els.installNativeWrap.hidden = !state.deferredInstallPrompt;
      els.btnShareInstallLink.hidden = typeof navigator.share !== "function";
      els.installModalBackdrop.hidden = false;
    }

    function closeInstallModal() {
      els.installModalBackdrop.hidden = true;
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      els.installNativeWrap.hidden = false;
    });

    window.addEventListener("appinstalled", () => {
      state.deferredInstallPrompt = null;
      els.btnInstallApp.hidden = true;
      if (els.footerInstallLink) els.footerInstallLink.hidden = true;
      closeInstallModal();
      showToast("Cyanotypie-Editor wurde installiert!");
    });

    els.btnInstallApp.addEventListener("click", openInstallModal);
    if (els.footerInstallLink) {
      els.footerInstallLink.addEventListener("click", (e) => {
        e.preventDefault();
        openInstallModal();
      });
    }
    els.btnCloseInstallModal.addEventListener("click", closeInstallModal);
    els.btnDismissInstallModal.addEventListener("click", closeInstallModal);
    els.installModalBackdrop.addEventListener("click", (e) => {
      if (e.target === els.installModalBackdrop) closeInstallModal();
    });

    els.btnTriggerNativeInstall.addEventListener("click", async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice.catch(() => {});
      state.deferredInstallPrompt = null;
      els.installNativeWrap.hidden = true;
    });

    els.btnCopyInstallLink.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(els.inpInstallLink.value);
        showToast("Installations-Link kopiert!");
      } catch {
        els.inpInstallLink.select();
        document.execCommand("copy");
        showToast("Installations-Link kopiert!");
      }
    });

    els.btnShareInstallLink.addEventListener("click", async () => {
      if (typeof navigator.share !== "function") return;
      try {
        await navigator.share({
          title: "Cyanotypie-Editor",
          text: "Installiere den Cyanotypie-Editor direkt auf deinem Handy (100 % lokal, A5/A4/A3 & Kacheln).",
          url: els.inpInstallLink.value,
        });
      } catch {
        // User canceled share sheet
      }
    });

    // Open guide automatically when visiting via ?install=1 deep link
    if (urlParams.get("install") === "1" && !isStandalone) {
      openInstallModal();
    }
  }

  /* -------------------------------------------------------------------
     Service Worker Registration (for offline PWA support)
     ------------------------------------------------------------------- */
  function registerServiceWorker() {
    if ("serviceWorker" in navigator && location.protocol === "https:" && !state.embed.active) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  bindEvents();
  syncControlsToUI();
  initMobileInstall();
  initEmbedBridge();
  registerServiceWorker();
})();
