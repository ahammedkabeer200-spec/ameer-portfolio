/**
 * AMEER SUHAIL PORTFOLIO — Premium Scroll Animations
 * Phase 1: Lenis Smooth Scroll
 * Phase 2: Floating Role Pills
 * Phase 3: Kinetic Horizontal Work Scroller
 * Phase 4: Scroll-triggered reveal animations
 */

(function() {
  'use strict';

  // ====== PHASE 0: ADAPTIVE HQ BACKGROUND ENGINE (PC & MOBILE: SEQUENCE / VIDEO / IMAGE) ======
  initBackgroundScrollCanvas();

  function initBackgroundScrollCanvas() {
    const canvas = document.getElementById('bgPortraitCanvas');
    const videoEl = document.getElementById('bgPortraitVideo');
    const staticImgEl = document.getElementById('bgPortraitStaticImg');
    const bgWrap = document.querySelector('.bg-scroll-canvas-wrap');
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const DEFAULT_FRAMES = 240;
    const defaultDesktopImages = new Array(DEFAULT_FRAMES);
    const defaultMobileImages = new Array(DEFAULT_FRAMES);
    const loadedDefaultDesktop = new Set();
    const loadedDefaultMobile = new Set();

    // Custom admin-configured backgrounds cached per device
    let heroBackgroundConfig = window.__heroBackgroundConfig || null;
    const customCache = {
      pc: { key: null, gen: 0, mode: 'default', frames: [], loaded: new Set(), decoding: new Set(), failed: new Set(), images: [], objectUrl: null, totalFrames: 0, keyStep: 8, pumpRunning: 0, config: {} },
      mobile: { key: null, gen: 0, mode: 'default', frames: [], loaded: new Set(), decoding: new Set(), failed: new Set(), images: [], objectUrl: null, totalFrames: 0, keyStep: 8, pumpRunning: 0, config: {} }
    };

    let targetProgress = 0;
    let currentProgress = 0;
    let lastDrawnIdx = -1;
    let lastDrawnImg = null;
    let lastDrawnHighQ = false;
    let forceRedraw = false;
    let lastIsMobile = null;
    let activeRenderMode = 'sequence'; // 'sequence' | 'video-loop' | 'video-scroll' | 'image'
    let activeVideoConfig = {};
    let defaultQueueGen = 0;
    let defaultBootTimer = null;

    // Performance & compositor state (avoids per-frame layout reflows and style invalidation)
    let cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    let lastDimVal = -1;
    let lastScrollPaintMs = 0;
    let lastTickMs = performance.now();
    let sharpSettleTimer = null;
    let activeDrawDpr = 1;

    function isMobileMode() {
      return window.innerWidth < 768 || window.innerHeight > window.innerWidth;
    }

    function refreshMaxScroll() {
      cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    }

    if (typeof ResizeObserver !== 'undefined' && document.body) {
      try {
        const ro = new ResizeObserver(refreshMaxScroll);
        ro.observe(document.body);
      } catch (e) {}
    }

    function getSourceDims(entry) {
      if (!entry) return null;
      if (typeof ImageBitmap !== 'undefined' && entry instanceof ImageBitmap) {
        return entry.width > 0 && entry.height > 0 ? { w: entry.width, h: entry.height } : null;
      }
      return entry.complete && entry.naturalWidth > 0 ? { w: entry.naturalWidth, h: entry.naturalHeight } : null;
    }

    function dataUrlToBlob(dataUrl) {
      const comma = dataUrl.indexOf(',');
      if (comma === -1) return null;
      const meta = dataUrl.slice(5, comma);
      const mime = meta.split(';')[0] || 'image/webp';
      const bin = atob(dataUrl.slice(comma + 1));
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }

    async function decodeFrameFast(src) {
      if (typeof createImageBitmap === 'function' && src && src.startsWith('data:')) {
        try {
          const blob = dataUrlToBlob(src);
          if (blob) return await createImageBitmap(blob);
        } catch (e) {
          // Fall back cleanly to HTMLImageElement
        }
      }
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = function () {
          if (img.decode) {
            img.decode().then(() => resolve(img)).catch(() => resolve(img));
          } else {
            resolve(img);
          }
        };
        img.onerror = reject;
        img.src = src;
      });
    }

    function disposeEntry(entry) {
      if (!entry) return;
      if (typeof ImageBitmap !== 'undefined' && entry instanceof ImageBitmap) {
        try { entry.close(); } catch (e) {}
      }
    }

    function clearStateImages(state) {
      if (!state || !Array.isArray(state.images)) return;
      state.images.forEach((entry) => {
        if (entry && entry !== lastDrawnImg) disposeEntry(entry);
      });
      state.images = [];
      state.loaded = new Set();
      state.decoding = new Set();
      state.failed = new Set();
    }

    function getMaxDecodedBudget(mobile, totalFrames) {
      if (totalFrames <= 120) return totalFrames;
      return mobile ? 140 : 280;
    }

    function evictFarthestFrame(state, focusIdx) {
      let worstIdx = -1;
      let worstDist = -1;
      const step = state.keyStep || 8;
      const lastIdx = (state.totalFrames || 1) - 1;

      state.loaded.forEach((k) => {
        if (k === 0 || k === lastIdx || k % step === 0) return;
        const entry = state.images[k];
        if (!entry || entry === lastDrawnImg) return;
        const d = Math.abs(k - focusIdx);
        if (d > 18 && d > worstDist) {
          worstDist = d;
          worstIdx = k;
        }
      });

      if (worstIdx !== -1) {
        disposeEntry(state.images[worstIdx]);
        state.images[worstIdx] = null;
        state.loaded.delete(worstIdx);
      }
    }

    function resolveUrl(url) {
      if (!url) return '';
      if (typeof window.resolveAssetUrl === 'function') {
        const resolved = window.resolveAssetUrl(url);
        // For images uploaded to GitHub, fallback if relative doesn't exist locally yet
        if (url.startsWith('assets/uploads/') && resolved === url && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
          return url;
        }
        return resolved;
      }
      return url;
    }

    function getDefaultFrameUrl(idx, mobile) {
      const num = String(idx + 1).padStart(3, '0');
      return mobile
        ? `assets/portrait-frames-mobile/frame-${num}.jpg?v=1`
        : `assets/portrait-frames/ezgif-frame-${num}.jpg?v=2`;
    }

    function getBestAvailableImage(targetIdx, mobile) {
      const state = customCache[mobile ? 'mobile' : 'pc'];
      if (state.mode === 'sequence' && state.totalFrames > 0) {
        if (state.loaded.has(targetIdx) && getSourceDims(state.images[targetIdx])) {
          return state.images[targetIdx];
        }
        for (let offset = 1; offset < state.totalFrames; offset++) {
          const prev = targetIdx - offset;
          if (prev >= 0 && state.loaded.has(prev) && getSourceDims(state.images[prev])) return state.images[prev];
          const next = targetIdx + offset;
          if (next < state.totalFrames && state.loaded.has(next) && getSourceDims(state.images[next])) return state.images[next];
        }
        return getSourceDims(state.images[0]) ? state.images[0] : (getSourceDims(lastDrawnImg) ? lastDrawnImg : null);
      }

      const loaded = mobile ? loadedDefaultMobile : loadedDefaultDesktop;
      const images = mobile ? defaultMobileImages : defaultDesktopImages;
      if (loaded.has(targetIdx) && getSourceDims(images[targetIdx])) return images[targetIdx];
      for (let offset = 1; offset < DEFAULT_FRAMES; offset++) {
        const prev = targetIdx - offset;
        if (prev >= 0 && loaded.has(prev) && getSourceDims(images[prev])) return images[prev];
        const next = targetIdx + offset;
        if (next < DEFAULT_FRAMES && loaded.has(next) && getSourceDims(images[next])) return images[next];
      }
      return getSourceDims(images[0]) ? images[0] : null;
    }

    function drawSourceToCanvas(source, iw, ih, opts, useHighQuality) {
      if (!source || !iw || !ih) return;

      const cw = canvas.width;
      const ch = canvas.height;
      const dpr = activeDrawDpr || Math.min(window.devicePixelRatio || 1, 1.5);
      const isMobile = isMobileMode();

      const fit = (opts && opts.fit) || 'smart';
      const posX = (opts && opts.posX !== undefined ? opts.posX : 50) / 100;
      const posY = (opts && opts.posY !== undefined ? opts.posY : 50) / 100;

      let nw, nh, nx, ny;

      if (fit === 'cover') {
        const scale = Math.max(cw / iw, ch / ih);
        nw = iw * scale;
        nh = ih * scale;
        nx = (cw - nw) * posX;
        ny = (ch - nh) * posY;
      } else if (fit === 'contain') {
        const scale = Math.min(cw / iw, ch / ih);
        nw = iw * scale;
        nh = ih * scale;
        nx = (cw - nw) * posX;
        ny = (ch - nh) * posY;
      } else if (fit === 'actual') {
        const scale = dpr;
        nw = iw * scale;
        nh = ih * scale;
        nx = (cw - nw) * posX;
        ny = (ch - nh) * posY;
      } else {
        // Smart default framing: preserve full portrait & hair headroom without zooming/cropping on short laptop screens
        if (isMobile) {
          const scale = Math.max(cw / iw, ch / ih);
          nw = iw * scale;
          nh = ih * scale;
          nx = (cw - nw) * posX;
          const mobilePosY = posY === 0.5 ? 0.2 : posY;
          ny = (ch - nh) * mobilePosY;
        } else {
          const customSeq = customCache.pc.mode !== 'default';
          if (customSeq) {
            const scale = Math.min(cw / iw, (ch * 0.94) / ih);
            nw = iw * scale;
            nh = ih * scale;
            nx = (cw - nw) * posX;
            // Anchor portrait cleanly to bottom edge so 100% of breathing headroom sits above the hair
            const baseAnchor = ch - nh;
            ny = posY === 0.5 ? Math.max(0, Math.round(baseAnchor)) : Math.max(0, Math.round(baseAnchor * posY));
          } else {
            const cssScale = Math.min(1.35, Math.max(0.70, (window.innerHeight * 0.92) / ih));
            const scale = cssScale * dpr;
            nw = iw * scale;
            nh = ih * scale;
            nx = (cw - nw) / 2;
            ny = Math.round((ch - nh) / 2);
          }
        }
      }

      // Skip redundant full-canvas black clear when scaled media fills entire frame
      if (nx > 0.5 || ny > 0.5 || (nx + nw) < cw - 0.5 || (ny + nh) < ch - 0.5) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, cw, ch);
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = useHighQuality ? 'high' : 'medium';
      try {
        ctx.drawImage(source, 0, 0, iw, ih, nx, ny, nw, nh);
      } catch (e) {
        return;
      }

      // Smoothly feather portrait frame edges into #000000 when letterboxed on desktop
      if (!isMobile && fit === 'smart') {
        const isCustomPc = customCache.pc.mode !== 'default';
        const fadeX = isCustomPc ? Math.min(160 * dpr, nw * 0.16) : Math.min(48 * dpr, nw * 0.06);
        const fadeY = isCustomPc ? Math.min(54 * dpr, nh * 0.08) : Math.min(24 * dpr, nh * 0.04);

        if (nx > 1) {
          const leftGrad = ctx.createLinearGradient(nx, 0, nx + fadeX, 0);
          leftGrad.addColorStop(0, '#000000');
          leftGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = leftGrad;
          ctx.fillRect(nx - 1, ny - 1, fadeX + 1, nh + 2);

          const rightGrad = ctx.createLinearGradient(nx + nw - fadeX, 0, nx + nw, 0);
          rightGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
          rightGrad.addColorStop(1, '#000000');
          ctx.fillStyle = rightGrad;
          ctx.fillRect(nx + nw - fadeX - 1, ny - 1, fadeX + 2, nh + 2);
        }

        if (ny > 1) {
          const topGrad = ctx.createLinearGradient(0, ny, 0, ny + fadeY);
          topGrad.addColorStop(0, '#000000');
          topGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = topGrad;
          ctx.fillRect(nx - 1, ny - 1, nw + 2, fadeY + 1);
        }

        if (ny + nh < ch - 1) {
          const botGrad = ctx.createLinearGradient(0, ny + nh - fadeY, 0, ny + nh);
          botGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
          botGrad.addColorStop(1, '#000000');
          ctx.fillStyle = botGrad;
          ctx.fillRect(nx - 1, ny + nh - fadeY - 1, nw + 2, fadeY + 2);
        }
      }
    }

    function scheduleSharpSettle() {
      if (sharpSettleTimer) clearTimeout(sharpSettleTimer);
      sharpSettleTimer = setTimeout(() => {
        sharpSettleTimer = null;
        if (!lastDrawnHighQ && activeRenderMode === 'sequence') {
          renderBgCurrent(true, true);
        }
      }, 140);
    }

    function renderBgCurrent(force, highQuality) {
      const mobile = isMobileMode();
      const devKey = mobile ? 'mobile' : 'pc';
      const customState = customCache[devKey];

      if (activeRenderMode === 'video-loop' || activeRenderMode === 'image') {
        return;
      }

      if (activeRenderMode === 'video-scroll') {
        if (videoEl && videoEl.readyState >= 2) {
          drawSourceToCanvas(videoEl, videoEl.videoWidth, videoEl.videoHeight, activeVideoConfig, Boolean(highQuality));
        }
        return;
      }

      if (customState.mode === 'pending') {
        return;
      }

      const total = (customState.mode === 'sequence' || customState.mode === 'loading') && customState.totalFrames > 0
        ? customState.totalFrames
        : DEFAULT_FRAMES;

      const idx = Math.max(0, Math.min(total - 1, Math.round(currentProgress * (total - 1))));
      if (customState.mode === 'sequence' && Math.abs(idx - (customState.lastPumpFocus ?? -999)) >= 4) {
        customState.lastPumpFocus = idx;
        startCustomQueue(devKey);
      }

      const img = customState.mode === 'loading' ? lastDrawnImg : getBestAvailableImage(idx, mobile);
      const dims = getSourceDims(img);
      const useHQ = Boolean(highQuality);

      if (dims && (force || img !== lastDrawnImg || (useHQ && !lastDrawnHighQ))) {
        drawSourceToCanvas(img, dims.w, dims.h, customState.config, useHQ);
        lastDrawnIdx = idx;
        lastDrawnImg = img;
        lastDrawnHighQ = useHQ;
        if (!useHQ) scheduleSharpSettle();
      }
    }

    function updateScrollDimming() {
      if (!bgWrap) return;
      const y = window.scrollY || 0;
      const vh = window.innerHeight || 800;
      // Keep hero vivid (0 dim); gently dim up to 0.45 via GPU-composited opacity overlay
      const dim = Math.min(0.45, Math.max(0, (y - vh * 0.15) / (vh * 0.7)) * 0.45);
      if (Math.abs(dim - lastDimVal) >= 0.004 || (dim === 0 && lastDimVal !== 0)) {
        lastDimVal = dim;
        bgWrap.style.setProperty('--bg-scroll-dim', dim.toFixed(3));
      }
    }

    function setLayerVisibility(mode, cfg) {
      activeRenderMode = mode;
      activeVideoConfig = cfg || {};
      const mobile = isMobileMode();
      const rawFit = (cfg && cfg.fit) || 'smart';
      const posX = (cfg && cfg.posX !== undefined) ? cfg.posX : 50;
      const rawPosY = (cfg && cfg.posY !== undefined) ? cfg.posY : 50;
      const fit = (rawFit === 'contain' || (!mobile && rawFit === 'smart')) ? 'contain' : 'cover';
      const posY = (rawFit === 'smart') ? (mobile ? 20 : 100) : rawPosY;

      if (mode === 'video-loop') {
        canvas.style.display = 'none';
        if (staticImgEl) staticImgEl.style.display = 'none';
        if (videoEl) {
          videoEl.style.display = 'block';
          videoEl.style.objectFit = fit;
          videoEl.style.objectPosition = `${posX}% ${posY}%`;
        }
      } else if (mode === 'image') {
        canvas.style.display = 'none';
        if (videoEl) {
          videoEl.pause();
          videoEl.style.display = 'none';
        }
        if (staticImgEl) {
          staticImgEl.style.display = 'block';
          staticImgEl.style.objectFit = fit;
          staticImgEl.style.objectPosition = `${posX}% ${posY}%`;
        }
      } else {
        // 'sequence' or 'video-scroll' rendered onto crisp Retina Canvas
        canvas.style.display = 'block';
        if (staticImgEl) staticImgEl.style.display = 'none';
        if (videoEl) {
          videoEl.pause();
          videoEl.style.display = 'none';
        }
      }
    }

    // Reconstruct Firestore chunked assets reliably (with per-chunk retry)
    async function loadFirestoreChunkedAsset(prefix, count, mimeType) {
      const db = typeof window.initFirebase === 'function' ? window.initFirebase() : null;
      if (!db || !prefix || !count) return null;

      async function fetchChunkWithRetry(i, retries = 2) {
        for (let attempt = 0; attempt <= retries; attempt++) {
          try {
            return await db.collection('content').doc(`${prefix}_${i}`).get();
          } catch (err) {
            if (attempt === retries) throw err;
            await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
          }
        }
      }

      const docs = await Promise.all(
        Array.from({ length: count }, (_, i) => fetchChunkWithRetry(i))
      );

      // Case 1: Sequence chunks ({ frames: [...] })
      const firstData = docs[0] && docs[0].exists ? docs[0].data() : null;
      if (firstData && Array.isArray(firstData.frames)) {
        const allFrames = [];
        docs.forEach(d => {
          if (d.exists && Array.isArray(d.data().frames)) {
            allFrames.push(...d.data().frames);
          }
        });
        return { type: 'sequence', frames: allFrames };
      }

      // Case 2: Base64 file chunks ({ data: "..." })
      let combinedBase64 = '';
      docs.forEach(d => {
        if (d.exists && d.data().data) {
          combinedBase64 += d.data().data;
        }
      });
      if (!combinedBase64) return null;

      const byteChars = atob(combinedBase64);
      const byteNums = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) {
        byteNums[i] = byteChars.charCodeAt(i);
      }
      const blob = new Blob([byteNums], { type: mimeType || 'application/octet-stream' });
      return { type: 'blobUrl', url: URL.createObjectURL(blob) };
    }

    async function applyDeviceConfig(mobile) {
      const devKey = mobile ? 'mobile' : 'pc';
      const state = customCache[devKey];
      const activeRoot = heroBackgroundConfig || window.__heroBackgroundConfig;
      const cfg = activeRoot && activeRoot[devKey];

      if (defaultBootTimer) {
        clearTimeout(defaultBootTimer);
        defaultBootTimer = null;
      }

      if (!activeRoot) {
        // Check cached custom frame 0 so repeat opens draw the exact custom photo at 0ms without flashing old defaults!
        try {
          const cachedRaw = localStorage.getItem(`ameer_cached_bg_frame0_${devKey}`);
          const cachedCfgRaw = localStorage.getItem('ameer_cached_hero_bg_cfg');
          const cachedCfg = cachedCfgRaw ? JSON.parse(cachedCfgRaw) : null;
          const devCachedCfg = cachedCfg && cachedCfg[devKey];
          if (!window.location.search.includes('preview=') && cachedRaw && devCachedCfg && devCachedCfg.mode && devCachedCfg.mode !== 'default') {
            const parsed = JSON.parse(cachedRaw);
            if (parsed && parsed.frame0) {
              state.gen++;
              clearStateImages(state);
              state.mode = 'sequence';
              state.config = devCachedCfg;
              state.frames = [parsed.frame0];
              state.totalFrames = 1;
              state.keyStep = 1;
              state.images = [null];
              setLayerVisibility('sequence', devCachedCfg);
              loadCustomFrame(0, devKey, function () { renderBgCurrent(true, true); });
              return;
            }
          }
        } catch (e) {}

        // Otherwise hold clean black canvas silently until Cloud Firestore resolves (never flash old default frames!)
        state.mode = 'pending';
        state.config = {};
        setLayerVisibility('sequence', {});
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const pendingGen = defaultQueueGen;
        defaultBootTimer = setTimeout(() => {
          if (pendingGen === defaultQueueGen && !(heroBackgroundConfig || window.__heroBackgroundConfig)) {
            state.mode = 'default';
            loadDefaultFrame(0, mobile, function () {
              renderBgCurrent(true, true);
              startDefaultQueue(mobile);
            });
          }
        }, 3500);
        return;
      }

      if (!cfg || !cfg.mode || cfg.mode === 'default') {
        try { localStorage.removeItem(`ameer_cached_bg_frame0_${devKey}`); } catch (e) {}
        state.mode = 'default';
        state.config = cfg || {};
        setLayerVisibility('sequence', state.config);
        loadDefaultFrame(0, mobile, function () {
          renderBgCurrent(true, true);
          startDefaultQueue(mobile);
        });
        return;
      }

      // Cancel any background default frame queue immediately for custom media
      defaultQueueGen++;
      const cfgKey = JSON.stringify({ m: cfg.mode, u: cfg.url, p: cfg.chunkPrefix, c: cfg.chunkCount, vp: cfg.videoPlayback, f: cfg.frames ? cfg.frames.length : 0 });
      state.config = cfg;

      if (cfg.mode === 'image') {
        setLayerVisibility('image', cfg);
        let srcUrl = cfg.url ? resolveUrl(cfg.url) : '';
        if (!srcUrl && cfg.chunkPrefix && state.key !== cfgKey) {
          const loaded = await loadFirestoreChunkedAsset(cfg.chunkPrefix, cfg.chunkCount || 1, cfg.mimeType || 'image/webp');
          if (loaded && loaded.url) {
            if (state.objectUrl) try { URL.revokeObjectURL(state.objectUrl); } catch (e) {}
            state.objectUrl = loaded.url;
            srcUrl = loaded.url;
          }
        } else if (state.objectUrl && state.key === cfgKey) {
          srcUrl = state.objectUrl;
        }
        state.mode = 'image';
        state.key = cfgKey;
        if (staticImgEl && srcUrl) {
          staticImgEl.src = srcUrl;
        }
        return;
      }

      if (cfg.mode === 'video') {
        const playback = cfg.videoPlayback === 'scroll' ? 'video-scroll' : 'video-loop';
        setLayerVisibility(playback, cfg);
        let vidUrl = cfg.url ? resolveUrl(cfg.url) : '';
        if (!vidUrl && cfg.chunkPrefix && state.key !== cfgKey) {
          const loaded = await loadFirestoreChunkedAsset(cfg.chunkPrefix, cfg.chunkCount || 1, cfg.mimeType || 'video/mp4');
          if (loaded && loaded.url) {
            if (state.objectUrl) try { URL.revokeObjectURL(state.objectUrl); } catch (e) {}
            state.objectUrl = loaded.url;
            vidUrl = loaded.url;
          }
        } else if (state.objectUrl && state.key === cfgKey) {
          vidUrl = state.objectUrl;
        }
        state.mode = 'video';
        state.key = cfgKey;
        if (videoEl && vidUrl) {
          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.setAttribute('muted', '');
          videoEl.setAttribute('playsinline', '');
          if (videoEl.getAttribute('src') !== vidUrl) {
            videoEl.pause();
            videoEl.src = vidUrl;
            videoEl.load();
          }
          if (playback === 'video-loop') {
            videoEl.loop = true;
            const p = videoEl.play();
            if (p && typeof p.catch === 'function') {
              p.catch(() => {
                const kick = () => {
                  videoEl.play().catch(() => {});
                  window.removeEventListener('touchstart', kick);
                  window.removeEventListener('pointerdown', kick);
                };
                window.addEventListener('touchstart', kick, { once: true, passive: true });
                window.addEventListener('pointerdown', kick, { once: true, passive: true });
              });
            }
          } else {
            videoEl.loop = false;
            videoEl.pause();
            videoEl.onloadeddata = () => renderBgCurrent(true);
            videoEl.onseeked = () => renderBgCurrent(true);
          }
        }
        return;
      }

      if (cfg.mode === 'sequence') {
        setLayerVisibility('sequence', cfg);
        if (state.key !== cfgKey) {
          state.gen++;
          clearStateImages(state);
          state.mode = 'loading';
          state.frames = [];
          state.pumpRunning = 0;

          const directFrames = Array.isArray(cfg.frames) ? cfg.frames.map(resolveUrl) : [];
          if (directFrames.length > 0) {
            state.mode = 'sequence';
            state.frames = directFrames;
            state.totalFrames = directFrames.length;
            state.keyStep = Math.max(4, Math.ceil(directFrames.length / 60));
            state.images = new Array(directFrames.length);
            state.key = cfgKey;
            loadCustomFrame(0, devKey, function () {
              renderBgCurrent(true, true);
              startCustomQueue(devKey);
            });
          } else if (cfg.chunkPrefix) {
            const db = typeof window.initFirebase === 'function' ? window.initFirebase() : null;
            const totalChunks = cfg.chunkCount || 1;
            const prefix = cfg.chunkPrefix;
            if (!db) return;

            async function fetchDocRetry(idx, retries = 2) {
              for (let a = 0; a <= retries; a++) {
                try {
                  return await db.collection('content').doc(`${prefix}_${idx}`).get();
                } catch (err) {
                  if (a === retries) throw err;
                  await new Promise(r => setTimeout(r, 300 * (a + 1)));
                }
              }
            }

            try {
              const doc0 = await fetchDocRetry(0);
              const d0 = doc0 && doc0.exists ? doc0.data() : null;
              if (!d0 || !Array.isArray(d0.frames) || d0.frames.length === 0) {
                throw new Error('Chunk 0 missing frames');
              }

              const expectedTotal = d0.totalSequenceFrames || cfg.totalFrames || d0.frames.length;
              state.mode = 'sequence';
              state.frames = new Array(expectedTotal);
              state.totalFrames = expectedTotal;
              state.keyStep = Math.max(4, Math.ceil(expectedTotal / 60));
              state.images = new Array(expectedTotal);
              state.loaded = new Set();
              state.decoding = new Set();
              state.key = cfgKey;

              d0.frames.forEach((f, idx) => { state.frames[idx] = f; });
              try {
                if (d0.frames[0] && d0.frames[0].length < 250000) {
                  localStorage.setItem(`ameer_cached_bg_frame0_${devKey}`, JSON.stringify({ key: cfgKey, frame0: d0.frames[0] }));
                }
              } catch (e) {}

              // Decode frame 0 immediately for instant display, then start controlled 2-worker scheduler
              loadCustomFrame(0, devKey, function () {
                renderBgCurrent(true, true);
                startCustomQueue(devKey);
              });

              if (totalChunks > 1) {
                const pendingChunks = new Set();
                for (let c = 1; c < totalChunks; c++) pendingChunks.add(c);
                const skeletonStep = Math.max(2, Math.floor(totalChunks / 10));
                const skeletonChunks = [];
                for (let c = skeletonStep; c < totalChunks; c += skeletonStep) skeletonChunks.push(c);
                if (!skeletonChunks.includes(totalChunks - 1)) skeletonChunks.push(totalChunks - 1);

                function takeNextPriorityChunk() {
                  // 1. Download evenly spaced global skeleton chunks first so 0..100% scroll works quickly
                  while (skeletonChunks.length > 0) {
                    const sk = skeletonChunks.shift();
                    if (pendingChunks.delete(sk)) return sk;
                  }
                  if (pendingChunks.size === 0) return null;
                  // 2. Next fetch whichever chunk is closest to current scroll position
                  const targetChunk = Math.max(1, Math.min(totalChunks - 1, Math.round(targetProgress * (totalChunks - 1))));
                  let bestC = -1;
                  let bestDist = Infinity;
                  pendingChunks.forEach((c) => {
                    const d = Math.abs(c - targetChunk);
                    if (d < bestDist) {
                      bestDist = d;
                      bestC = c;
                    }
                  });
                  if (bestC !== -1) {
                    pendingChunks.delete(bestC);
                    return bestC;
                  }
                  return null;
                }

                const chunkDocs = new Array(totalChunks);
                chunkDocs[0] = doc0;

                async function streamWorker() {
                  while (state.key === cfgKey) {
                    const c = takeNextPriorityChunk();
                    if (c === null) return;
                    const snap = await fetchDocRetry(c);
                    chunkDocs[c] = snap;
                    if (snap && snap.exists && Array.isArray(snap.data().frames) && state.key === cfgKey) {
                      const data = snap.data();
                      const startIdx = typeof data.startFrameIndex === 'number' ? data.startFrameIndex : null;
                      if (startIdx !== null) {
                        data.frames.forEach((f, idx) => { state.frames[startIdx + idx] = f; });
                        startCustomQueue(devKey);
                      }
                    }
                  }
                }
                const streamPool = mobile ? 3 : 4;
                const workers = Array.from({ length: Math.min(streamPool, totalChunks - 1) }, () => streamWorker());
                await Promise.all(workers);

                if (state.key === cfgKey) {
                  // Finalize sequential fallback chunks (if old chunk format without startFrameIndex)
                  let pos = d0.frames.length;
                  for (let c = 1; c < totalChunks; c++) {
                    const snap = chunkDocs[c];
                    if (snap && snap.exists && Array.isArray(snap.data().frames)) {
                      const data = snap.data();
                      if (typeof data.startFrameIndex !== 'number') {
                        data.frames.forEach((f, idx) => { state.frames[pos + idx] = f; });
                        pos += data.frames.length;
                      }
                    }
                  }
                  const validLen = state.frames.filter(Boolean).length;
                  if (validLen > 0 && validLen !== state.totalFrames && state.frames.some(x => !x)) {
                    state.frames = state.frames.filter(Boolean);
                    state.totalFrames = state.frames.length;
                    state.keyStep = Math.max(4, Math.ceil(state.totalFrames / 60));
                  }
                  startCustomQueue(devKey);
                }
              }
            } catch (seqErr) {
              console.warn('Sequence load fallback:', seqErr);
              state.mode = 'default';
              loadDefaultFrame(0, mobile, function () {
                renderBgCurrent(true, true);
                startDefaultQueue(mobile);
              });
            }
          } else {
            state.mode = 'default';
            loadDefaultFrame(0, mobile, function () {
              renderBgCurrent(true, true);
              startDefaultQueue(mobile);
            });
          }
        } else {
          state.mode = 'sequence';
          renderBgCurrent(true, true);
        }
      }
    }

    function resizeBgCanvas() {
      const mobile = isMobileMode();
      const rawDpr = window.devicePixelRatio || 1;
      const capDpr = Math.min(rawDpr, mobile ? 1.5 : 1.25);
      let cw = Math.round(window.innerWidth * capDpr);
      let ch = Math.round(window.innerHeight * capDpr);
      const maxW = mobile ? 960 : 1600;
      const maxH = mobile ? 1440 : 1000;
      if (cw > maxW || ch > maxH) {
        const shrink = Math.min(maxW / cw, maxH / ch);
        cw = Math.max(1, Math.round(cw * shrink));
        ch = Math.max(1, Math.round(ch * shrink));
      }
      activeDrawDpr = cw / Math.max(1, window.innerWidth);
      canvas.width = cw;
      canvas.height = ch;
      refreshMaxScroll();

      if (lastIsMobile !== mobile) {
        lastIsMobile = mobile;
        applyDeviceConfig(mobile);
      } else {
        renderBgCurrent(true, true);
      }
    }

    window.addEventListener('resize', resizeBgCanvas, { passive: true });
    window.addEventListener('heroBackgroundUpdated', function (e) {
      heroBackgroundConfig = e.detail || null;
      applyDeviceConfig(isMobileMode());
    });

    function bgAnimationLoop(now) {
      const tNow = now || performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (tNow - lastTickMs) / 1000));
      lastTickMs = tNow;

      updateScrollDimming();

      if (cachedMaxScroll <= 0 && document.documentElement.scrollHeight > window.innerHeight) {
        refreshMaxScroll();
      }
      if (cachedMaxScroll > 0) {
        targetProgress = Math.max(0, Math.min(1, window.scrollY / cachedMaxScroll));
      }

      const diff = targetProgress - currentProgress;
      if (Math.abs(diff) > 0.00015 || forceRedraw) {
        lastScrollPaintMs = tNow;
        if (Math.abs(diff) > 0.00015) {
          // Frame-rate independent smooth damping paired cleanly with Lenis/native scroll
          const lerpFactor = 1 - Math.exp(-20 * dt);
          currentProgress += diff * lerpFactor;
        } else {
          currentProgress = targetProgress;
        }
        const wasForced = forceRedraw;
        forceRedraw = false;

        if (activeRenderMode === 'video-scroll' && videoEl && videoEl.duration && !videoEl.seeking) {
          const targetTime = Math.max(0, Math.min(videoEl.duration - 0.02, currentProgress * videoEl.duration));
          if (Math.abs(videoEl.currentTime - targetTime) > 0.025) {
            videoEl.currentTime = targetTime;
          }
        } else {
          renderBgCurrent(wasForced, false);
        }
      }

      requestAnimationFrame(bgAnimationLoop);
    }

    // Default sequence loader
    function loadDefaultFrame(idx, mobile, onDone) {
      const devState = customCache[mobile ? 'mobile' : 'pc'];
      if (devState && devState.mode !== 'default') return;
      const loaded = mobile ? loadedDefaultMobile : loadedDefaultDesktop;
      const images = mobile ? defaultMobileImages : defaultDesktopImages;

      if (loaded.has(idx)) {
        if (onDone) onDone();
        return;
      }
      const img = new Image();
      function onReady() {
        images[idx] = img;
        loaded.add(idx);
        if (Math.abs(idx - lastDrawnIdx) <= 8 && isMobileMode() === mobile) {
          forceRedraw = true;
        }
        if (onDone) onDone();
      }
      img.onload = function () {
        if (img.decode) {
          img.decode().then(onReady).catch(onReady);
        } else {
          onReady();
        }
      };
      img.onerror = function () { if (onDone) onDone(); };
      img.src = getDefaultFrameUrl(idx, mobile);
    }

    function startDefaultQueue(mobile) {
      const gen = defaultQueueGen;
      const queue = [];
      for (let i = 6; i < DEFAULT_FRAMES; i += 6) queue.push(i);
      if (!queue.includes(DEFAULT_FRAMES - 1)) queue.push(DEFAULT_FRAMES - 1);
      for (let i = 1; i < DEFAULT_FRAMES; i++) {
        if (i % 6 !== 0 && i !== DEFAULT_FRAMES - 1) queue.push(i);
      }
      let cursor = 0;
      const WORKERS = 4;
      function nextWorker() {
        if (gen !== defaultQueueGen) return;
        const devState = customCache[mobile ? 'mobile' : 'pc'];
        if (devState && devState.mode !== 'default') return;
        if (cursor >= queue.length) return;
        loadDefaultFrame(queue[cursor++], mobile, nextWorker);
      }
      for (let w = 0; w < WORKERS; w++) nextWorker();
    }

    // Custom uploaded sequence loader (off-main-thread createImageBitmap + bounded memory pool)
    function loadCustomFrame(idx, devKey, onDone) {
      const state = customCache[devKey];
      if (!state || state.loaded.has(idx) || state.decoding.has(idx) || !state.frames[idx]) {
        if (onDone) onDone();
        return;
      }
      const decodeGen = state.gen;
      const mobile = devKey === 'mobile';
      const focusIdx = Math.max(0, Math.min((state.totalFrames || 1) - 1, Math.round(targetProgress * ((state.totalFrames || 1) - 1))));
      const budget = getMaxDecodedBudget(mobile, state.totalFrames || 1);

      if (state.loaded.size >= budget) {
        evictFarthestFrame(state, focusIdx);
      }

      state.decoding.add(idx);
      decodeFrameFast(state.frames[idx]).then((entry) => {
        state.decoding.delete(idx);
        if (state.gen !== decodeGen || !state.frames[idx]) {
          disposeEntry(entry);
          if (onDone) onDone();
          return;
        }
        state.images[idx] = entry;
        state.loaded.add(idx);
        const curKey = isMobileMode() ? 'mobile' : 'pc';
        if (Math.abs(idx - lastDrawnIdx) <= 8 && curKey === devKey) {
          forceRedraw = true;
        }
        if (onDone) onDone();
      }).catch(() => {
        state.decoding.delete(idx);
        if (state.failed) state.failed.add(idx);
        if (onDone) onDone();
      });
    }

    function pickNextCustomDecodeIdx(state, devKey) {
      const total = state.totalFrames;
      if (!total) return null;
      const mobile = devKey === 'mobile';
      const focus = Math.max(0, Math.min(total - 1, Math.round(targetProgress * (total - 1))));
      const isAvail = (i) => i >= 0 && i < total && state.frames[i] && !state.loaded.has(i) && !state.decoding.has(i) && !(state.failed && state.failed.has(i));

      // 1. Immediate proximity window around scroll position (keeps active scrub 60fps)
      if (isAvail(focus)) return { idx: focus, urgent: true };
      const urgentRadius = 16;
      for (let d = 1; d <= urgentRadius; d++) {
        if (isAvail(focus + d)) return { idx: focus + d, urgent: true };
        if (isAvail(focus - d)) return { idx: focus - d, urgent: true };
      }

      // Pause non-urgent background decoding briefly while actively drawing scroll frames
      if (performance.now() - lastScrollPaintMs < 75) {
        return { pauseMs: 85 };
      }

      // 2. Global skeleton keyframes (even spacing across entire page)
      const step = state.keyStep || 8;
      for (let i = 0; i < total; i += step) {
        if (isAvail(i)) return { idx: i, urgent: false };
      }
      if (isAvail(total - 1)) return { idx: total - 1, urgent: false };

      // 3. Smooth neighbor window around cursor up to cache budget (never thrashes memory)
      const budget = getMaxDecodedBudget(mobile, total);
      const rollingBudget = Math.max(32, budget - 64);
      const fillRadius = Math.min(total, Math.floor(rollingBudget * 0.4));
      for (let d = urgentRadius + 1; d <= fillRadius; d++) {
        if (isAvail(focus + d)) return { idx: focus + d, urgent: false };
        if (isAvail(focus - d)) return { idx: focus - d, urgent: false };
      }

      return null;
    }

    function startCustomQueue(devKey) {
      const state = customCache[devKey];
      if (!state || !state.totalFrames) return;
      const maxWorkers = 2;
      const needed = maxWorkers - state.pumpRunning;
      if (needed <= 0) return;
      const runGen = state.gen;

      function pumpWorker() {
        if (state.gen !== runGen || state.mode !== 'sequence') {
          state.pumpRunning = Math.max(0, state.pumpRunning - 1);
          return;
        }
        const pick = pickNextCustomDecodeIdx(state, devKey);
        if (!pick) {
          state.pumpRunning = Math.max(0, state.pumpRunning - 1);
          return;
        }
        if (pick.pauseMs) {
          setTimeout(pumpWorker, pick.pauseMs);
          return;
        }
        loadCustomFrame(pick.idx, devKey, function () {
          if (pick.urgent) {
            pumpWorker();
          } else {
            // Yield gently between background decodes so rAF & user scrolling stay locked at 60fps
            setTimeout(pumpWorker, 8);
          }
        });
      }

      state.pumpRunning += needed;
      for (let w = 0; w < needed; w++) {
        pumpWorker();
      }
    }

    resizeBgCanvas();
    requestAnimationFrame(bgAnimationLoop);
  }

  // Wait for all libraries to load (guarantees single initialization)
  function waitForLibs(cb) {
    let initialized = false;
    function done() {
      if (initialized) return;
      initialized = true;
      clearInterval(check);
      clearTimeout(safetyTimer);
      cb();
    }
    const check = setInterval(() => {
      if (typeof gsap !== 'undefined' && typeof ScrollTrigger !== 'undefined' && typeof Lenis !== 'undefined') {
        done();
      }
    }, 100);
    // Safety timeout: proceed without libs after 5s
    const safetyTimer = setTimeout(done, 5000);
  }

  waitForLibs(initAllAnimations);

  function initAllAnimations() {
    // ====== PHASE 1: LENIS SMOOTH SCROLL ======
    if (typeof Lenis !== 'undefined') {
      const lenis = new Lenis({
        duration: 1.2,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        orientation: 'vertical',
        gestureOrientation: 'vertical',
        smoothWheel: true,
        wheelMultiplier: 1,
        touchMultiplier: 2,
        infinite: false,
        prevent: (node) => !!(node && node.closest && node.closest('#caseStudyModal, #allProjectsModal, [data-lenis-prevent]'))
      });
      window.__lenis = lenis;

      // Connect Lenis to GSAP's ticker for perfect sync
      if (typeof gsap !== 'undefined') {
        gsap.ticker.add((time) => {
          lenis.raf(time * 1000);
        });
        gsap.ticker.lagSmoothing(0);
      } else {
        // Fallback RAF loop
        function raf(time) {
          lenis.raf(time);
          requestAnimationFrame(raf);
        }
        requestAnimationFrame(raf);
      }

      // Make Lenis work with anchor links
      document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', (e) => {
          const target = document.querySelector(anchor.getAttribute('href'));
          if (target) {
            e.preventDefault();
            lenis.scrollTo(target, { offset: -80 });
          }
        });
      });
    }

    if (typeof gsap === 'undefined' || typeof ScrollTrigger === 'undefined') return;
    gsap.registerPlugin(ScrollTrigger);

    // ====== PHASE 2: FLOATING ROLE PILLS ======
    const pills = document.querySelectorAll('.role-pill');
    if (pills.length) {
      pills.forEach((pill, i) => {
        // Quick subtle entrance that never leaves pills dim or hidden on first paint
        gsap.fromTo(pill, {
          opacity: 0.9,
          y: 6
        }, {
          opacity: 1,
          y: 0,
          duration: 0.35,
          delay: i * 0.06,
          ease: 'power2.out'
        });

        // Subtle continuous floating animation (bounded to avoid row overlap)
        gsap.to(pill, {
          y: i % 2 === 0 ? -2 : 2,
          duration: 2.2 + i * 0.4,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
          delay: 0.35 + i * 0.25
        });
      });
    }

    // ====== PHASE 3: HERO ENTRANCE ANIMATIONS ======
    const heroHeadline = document.getElementById('heroHeadlineText');
    const heroLead = document.getElementById('heroLeadText');
    const heroBg = document.querySelector('.hero-backdrop-word');
    const heroImg = document.getElementById('heroPortraitImg');
    const heroSig = document.querySelector('.signature-wrapper');

    if (heroHeadline) {
      gsap.fromTo(heroHeadline, { opacity: 0.92, y: 10 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out', clearProps: 'transform,opacity' });
    }
    if (heroLead) {
      gsap.fromTo(heroLead, { opacity: 0.92, y: 8 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out', delay: 0.05, clearProps: 'transform,opacity' });
    }
    if (heroBg) {
      gsap.fromTo(heroBg, { opacity: 0.9, scale: 0.98 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'power2.out' });
      // Subtle parallax on scroll without slicing watermark at top
      gsap.to(heroBg, {
        yPercent: -10,
        ease: 'none',
        scrollTrigger: {
          trigger: '.hero-section',
          start: 'top top',
          end: 'bottom top',
          scrub: true
        }
      });
    }
    if (heroImg) {
      gsap.fromTo(heroImg, { opacity: 0.9, y: 16 }, { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out', clearProps: 'transform,opacity' });
    }
    if (heroSig) {
      gsap.fromTo(heroSig, { opacity: 0.92, y: 8 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out', delay: 0.08, clearProps: 'transform,opacity' });
    }

    // ====== PHASE 4: KINETIC HORIZONTAL WORK SCROLLER ======
    const trackWrapper = document.querySelector('.kinetic-track-wrapper');
    const track = document.querySelector('.kinetic-track');
    const kineticSection = document.querySelector('.kinetic-work-section');
    let kineticTween = null;

    function initKineticTrack() {
      if (!trackWrapper || !track || !kineticSection) return;
      const cards = track.querySelectorAll('.project-card-mini, .modal-project-card');
      if (cards.length === 0) return;

      if (kineticTween) {
        if (kineticTween.scrollTrigger) kineticTween.scrollTrigger.kill();
        kineticTween.kill();
        kineticTween = null;
      }

      // On mobile (<768px), let cards flow natively vertically
      if (window.innerWidth <= 768) {
        gsap.set(track, { clearProps: 'all' });
        return;
      }

      const totalScroll = track.scrollWidth - trackWrapper.offsetWidth;
      if (totalScroll > 0) {
        kineticTween = gsap.to(track, {
          x: () => -totalScroll,
          ease: 'none',
          scrollTrigger: {
            id: 'horizontalScroll',
            trigger: kineticSection,
            start: 'top 12%',
            end: () => '+=' + (totalScroll * 1.2),
            scrub: 1,
            pin: true,
            anticipatePin: 1,
            invalidateOnRefresh: true
          }
        });

        // Stagger entrance for each card
        cards.forEach((card, i) => {
          gsap.fromTo(card, {
            opacity: 0,
            y: 30
          }, {
            opacity: 1,
            y: 0,
            duration: 0.6,
            delay: i * 0.1,
            ease: 'power2.out'
          });
        });

        ScrollTrigger.refresh();
      }
    }
    window.initKineticTrack = initKineticTrack;

    // Initial run with fallback timeout
    setTimeout(initKineticTrack, 600);
    setTimeout(initKineticTrack, 1500);

    // ====== PHASE 5: GENERAL SCROLL REVEAL ANIMATIONS ======
    // Vertical-only reveals prevent horizontal viewport overflow and stay visible once triggered
    function bindScrollReveal(selector, fromY, staggerCap) {
      document.querySelectorAll(selector).forEach((el, i) => {
        if (el.dataset.revealBound === '1') return;
        el.dataset.revealBound = '1';
        gsap.fromTo(el, { opacity: 0, y: fromY }, {
          opacity: 1,
          y: 0,
          duration: 0.48,
          delay: Math.min(i * 0.05, staggerCap),
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: el,
            start: 'top 97%',
            toggleActions: 'play none none none'
          }
        });
      });
    }

    function initScrollReveals() {
      bindScrollReveal('.reveal-up', 22, 0.15);
      bindScrollReveal('.about-metric-item', 16, 0.15);
      bindScrollReveal('.toc-dir-item', 14, 0.15);
      bindScrollReveal('.service-item-mini', 14, 0.2);
      ScrollTrigger.refresh();
    }

    window.initScrollReveals = initScrollReveals;
    initScrollReveals();

    // Ensure async Firestore renders (services & projects) bind reveals and update ScrollTrigger positions
    const servicesContainer = document.getElementById('servicesListContainer');
    if (servicesContainer && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => initScrollReveals());
      obs.observe(servicesContainer, { childList: true });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => ScrollTrigger.refresh()).catch(() => {});
    }

    // Watermark parallax
    const watermark = document.querySelector('.kinetic-watermark');
    if (watermark) {
      gsap.to(watermark, {
        xPercent: -15,
        ease: 'none',
        scrollTrigger: {
          trigger: kineticSection,
          start: 'top bottom',
          end: 'bottom top',
          scrub: true
        }
      });
    }

    console.log('✦ Premium animations initialized (Lenis + GSAP + ScrollTrigger)');
  }
})();
