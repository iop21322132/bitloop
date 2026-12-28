/* Fast client-side MP4 exporter for Bitloop binary-digit canvas renders.
   Primary path: WebCodecs VideoEncoder (+ AudioEncoder AAC) + BitloopMp4Muxer (typically 3x-15x faster than real-time).
   Fallback path: Multi-codec MediaRecorder (MP4 H.264 L4.0+ -> MP4 generic -> WebM -> browser default). */
(function (root) {
  'use strict';

  const MP4_WITH_AUDIO = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.4D4028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E028,mp4a.40.2',
    'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=vp09.00.10.08,mp4a.40.2',
    'video/mp4;codecs=vp9,opus',
    'video/mp4',
  ];

  const MP4_VIDEO_ONLY = [
    'video/mp4;codecs=avc1.640028',
    'video/mp4;codecs=avc1.4D4028',
    'video/mp4;codecs=avc1.42E028',
    'video/mp4;codecs=avc1.4D401F',
    'video/mp4;codecs=avc1',
    'video/mp4;codecs=h264',
    'video/mp4;codecs=vp09.00.10.08',
    'video/mp4;codecs=vp9',
    'video/mp4',
  ];

  const WEBM_WITH_AUDIO = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];

  const WEBM_VIDEO_ONLY = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];

  const WEBCODECS_VIDEO = [
    'avc1.640028',
    'avc1.4D4028',
    'avc1.42E028',
    'avc1.4D401F',
    'avc1.42001f',
  ];

  const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];

  function synthAacAsc(sampleRate, channels) {
    let freqIdx = AAC_RATES.indexOf(sampleRate);
    if (freqIdx === -1) freqIdx = 3; // 48000
    const ch = Math.max(1, Math.min(2, channels));
    // AAC-LC (objectType = 2): 5 bits objectType, 4 bits freqIdx, 4 bits channelConfig, 3 bits zero
    const b0 = (2 << 3) | ((freqIdx >> 1) & 0x07);
    const b1 = ((freqIdx & 0x01) << 7) | ((ch & 0x0f) << 3);
    return new Uint8Array([b0, b1]);
  }

  function buildCodecCandidates(hasAudio) {
    if (typeof root.MediaRecorder === 'undefined') {
      throw new Error('Браузер не поддерживает запись видео');
    }

    const isSup = (m) => {
      try {
        return root.MediaRecorder.isTypeSupported(m);
      } catch (_) {
        return false;
      }
    };

    const candidates = [];
    const seen = new Set();
    const pushList = (list, includesAudio) => {
      for (let i = 0; i < list.length; i++) {
        const mimeType = list[i];
        const key = `${mimeType}|${includesAudio ? 1 : 0}`;
        if (seen.has(key) || !isSup(mimeType)) continue;
        seen.add(key);
        candidates.push({
          mimeType,
          ext: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm',
          includesAudio,
        });
      }
    };

    if (hasAudio) {
      pushList(MP4_WITH_AUDIO, true);
      pushList(MP4_VIDEO_ONLY, false);
      pushList(WEBM_WITH_AUDIO, true);
      pushList(WEBM_VIDEO_ONLY, false);
    } else {
      pushList(MP4_VIDEO_ONLY, false);
      pushList(WEBM_VIDEO_ONLY, false);
    }

    if (hasAudio) candidates.push({ mimeType: '', ext: 'mp4', includesAudio: true });
    candidates.push({ mimeType: '', ext: 'mp4', includesAudio: false });
    return candidates;
  }

  function computeEvenSize(srcW, srcH, maxSideOverride) {
    const w = Math.max(1, srcW || 720);
    const h = Math.max(1, srcH || 720);
    const maxSrc = Math.max(w, h);

    let targetMax = maxSrc;
    if (targetMax < 720) targetMax = 720;
    const cap = maxSideOverride || 1080;
    if (targetMax > cap) targetMax = cap;

    const scale = targetMax / maxSrc;
    return {
      width: Math.max(2, Math.round((w * scale) / 2) * 2),
      height: Math.max(2, Math.round((h * scale) / 2) * 2),
    };
  }

  function baseNameWithoutExt(name) {
    const raw = String(name || 'bitloop').trim();
    const dot = raw.lastIndexOf('.');
    const stem = (dot > 0 ? raw.slice(0, dot) : raw).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    return stem || 'bitloop';
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      try { document.body.removeChild(a); } catch (_) {}
      URL.revokeObjectURL(url);
    }, 10000);
  }

  function waitVideoEvent(video, eventName, timeoutMs) {
    return new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        video.removeEventListener(eventName, onOk);
        video.removeEventListener('error', onErr);
        window.clearTimeout(timer);
      };
      const onOk = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      const onErr = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('Не удалось прочитать видео для экспорта'));
      };
      const timer = window.setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      }, timeoutMs || 5000);
      video.addEventListener(eventName, onOk, { once: true });
      video.addEventListener('error', onErr, { once: true });
    });
  }

  function attachOffscreenCanvas(canvas) {
    canvas.style.position = 'fixed';
    canvas.style.left = '-99999px';
    canvas.style.top = '0';
    canvas.style.width = '1px';
    canvas.style.height = '1px';
    canvas.style.opacity = '0';
    canvas.style.pointerEvents = 'none';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
  }

  async function findSupportedVideoConfig(width, height, fps, bitrate) {
    if (typeof root.VideoEncoder !== 'function' || typeof root.VideoFrame !== 'function') return null;
    const accelModes = ['prefer-hardware', 'no-preference'];
    for (let a = 0; a < accelModes.length; a++) {
      for (let i = 0; i < WEBCODECS_VIDEO.length; i++) {
        const cfg = {
          codec: WEBCODECS_VIDEO[i],
          width,
          height,
          bitrate,
          framerate: fps,
          hardwareAcceleration: accelModes[a],
          avc: { format: 'avc' },
        };
        try {
          const check = await root.VideoEncoder.isConfigSupported(cfg);
          if (check && check.supported) return cfg;
        } catch (_) {}
      }
    }
    return null;
  }

  async function encodeAudioFast(file, maxDurationSec, isCancelled) {
    const AudioCtx = root.AudioContext || root.webkitAudioContext;
    if (!AudioCtx) return { hasAudio: false, track: null };

    let raw;
    try {
      raw = await file.arrayBuffer();
    } catch (_) {
      return { hasAudio: false, track: null };
    }
    if (isCancelled()) throw new Error('CANCELLED');

    let audioBuf;
    const ctx = new AudioCtx();
    try {
      audioBuf = await ctx.decodeAudioData(raw.slice(0));
    } catch (_) {
      // File has no decodable audio track
      return { hasAudio: false, track: null };
    } finally {
      try { await ctx.close(); } catch (_) {}
    }

    if (!audioBuf || !audioBuf.numberOfChannels || !audioBuf.length) {
      return { hasAudio: false, track: null };
    }

    // Audio exists — check whether WebCodecs AudioEncoder supports AAC-LC (mp4a.40.2)
    if (typeof root.AudioEncoder !== 'function' || typeof root.AudioData !== 'function') {
      return { hasAudio: true, track: null };
    }

    const channels = Math.min(2, audioBuf.numberOfChannels);
    const sampleRate = audioBuf.sampleRate;
    const bitrate = 128000;
    const cfg = {
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: channels,
      bitrate,
    };

    try {
      const check = await root.AudioEncoder.isConfigSupported(cfg);
      if (!check || !check.supported) return { hasAudio: true, track: null };
    } catch (_) {
      return { hasAudio: true, track: null };
    }

    const samples = [];
    let asc = null;
    let encErr = null;

    const encoder = new root.AudioEncoder({
      output(chunk, meta) {
        if (!asc && meta && meta.decoderConfig && meta.decoderConfig.description) {
          const d = meta.decoderConfig.description;
          asc = new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer, d.byteOffset || 0, d.byteLength);
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({
          data,
          timestamp: chunk.timestamp,
          duration: chunk.duration || 0,
        });
      },
      error(err) {
        encErr = err;
      },
    });

    encoder.configure(cfg);

    const maxFrames = Math.min(audioBuf.length, Math.ceil(maxDurationSec * sampleRate));
    const chunkFrames = 4096;
    for (let offset = 0; offset < maxFrames; offset += chunkFrames) {
      if (isCancelled()) {
        try { encoder.close(); } catch (_) {}
        throw new Error('CANCELLED');
      }
      if (encErr) break;
      const len = Math.min(chunkFrames, maxFrames - offset);
      const planar = new Float32Array(len * channels);
      for (let ch = 0; ch < channels; ch++) {
        const src = audioBuf.getChannelData(ch);
        planar.set(src.subarray(offset, offset + len), ch * len);
      }
      const ad = new root.AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: len,
        numberOfChannels: channels,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data: planar,
      });
      encoder.encode(ad);
      ad.close();
    }

    await encoder.flush();
    try { encoder.close(); } catch (_) {}

    if (encErr || !samples.length) {
      return { hasAudio: true, track: null };
    }

    return {
      hasAudio: true,
      track: {
        sampleRate,
        channels,
        bitrate,
        asc: asc || synthAacAsc(sampleRate, channels),
        samples,
      },
    };
  }

  function startExport(file, previewRenderer, callbacks) {
    const cb = callbacks || {};
    const onProgress = typeof cb.onProgress === 'function' ? cb.onProgress : () => {};

    let cancelled = false;
    let activeRecorder = null;
    let activeRaf = 0;
    let activeVideo = null;
    let activeVideoUrl = '';
    let activeAudioCtx = null;
    let activeVideoStream = null;
    let activeCanvas = null;
    let activeRenderer = null;
    let activeVideoEncoder = null;

    const cleanup = () => {
      if (activeRaf) {
        cancelAnimationFrame(activeRaf);
        activeRaf = 0;
      }
      if (activeVideoEncoder) {
        try { activeVideoEncoder.close(); } catch (_) {}
        activeVideoEncoder = null;
      }
      if (activeVideo) {
        try {
          activeVideo.pause();
          activeVideo.removeAttribute('src');
          activeVideo.load();
        } catch (_) {}
        activeVideo = null;
      }
      if (activeVideoUrl) {
        try { URL.revokeObjectURL(activeVideoUrl); } catch (_) {}
        activeVideoUrl = '';
      }
      if (activeVideoStream) {
        activeVideoStream.getTracks().forEach((t) => {
          try { t.stop(); } catch (_) {}
        });
        activeVideoStream = null;
      }
      if (activeAudioCtx) {
        try { activeAudioCtx.close(); } catch (_) {}
        activeAudioCtx = null;
      }
      if (activeRenderer) {
        activeRenderer.destroy();
        activeRenderer = null;
      }
      if (activeCanvas && activeCanvas.parentNode) {
        try { activeCanvas.parentNode.removeChild(activeCanvas); } catch (_) {}
        activeCanvas = null;
      }
    };

    // Fast non-realtime WebCodecs + pure-JS MP4 muxer path
    const exportFastWebCodecs = async (sourceInfo, exportCanvas, width, height) => {
      if (!root.BitloopMp4Muxer) return null;
      if (sourceInfo.kind === 'video' && sourceInfo.duration > 30) return null;

      const fps = 24;
      const vCfg = await findSupportedVideoConfig(width, height, fps, 5_500_000);
      if (!vCfg) return null;
      if (cancelled) throw new Error('CANCELLED');

      let audioTrack = null;
      if (sourceInfo.kind === 'video') {
        const durationCap = Math.min(30, Number.isFinite(sourceInfo.duration) && sourceInfo.duration > 0 ? sourceInfo.duration : 10);
        const audioRes = await encodeAudioFast(file, durationCap, () => cancelled);
        // Preserve audio: if video has sound and AAC AudioEncoder is unavailable, fall back to MediaRecorder
        if (audioRes.hasAudio && !audioRes.track) return null;
        audioTrack = audioRes.track;
      }

      const samples = [];
      let avcC = null;
      let encErr = null;

      const encoder = new root.VideoEncoder({
        output(chunk, meta) {
          if (!avcC && meta && meta.decoderConfig && meta.decoderConfig.description) {
            const d = meta.decoderConfig.description;
            avcC = new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer, d.byteOffset || 0, d.byteLength);
          }
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          samples.push({
            data,
            timestamp: chunk.timestamp,
            duration: chunk.duration || Math.round(1_000_000 / fps),
            key: chunk.type === 'key',
          });
        },
        error(err) {
          encErr = err;
        },
      });
      activeVideoEncoder = encoder;
      encoder.configure(vCfg);

      const frameDurationUs = Math.round(1_000_000 / fps);
      const waitBackpressure = async () => {
        if (encoder.encodeQueueSize > 6) {
          await new Promise((r) => setTimeout(r, 0));
        }
      };

      if (sourceInfo.kind === 'video') {
        const video = document.createElement('video');
        activeVideo = video;
        activeVideoUrl = URL.createObjectURL(file);
        video.playsInline = true;
        video.preload = 'auto';
        video.muted = true;
        video.src = activeVideoUrl;
        video.load();
        await waitVideoEvent(video, 'loadeddata', 8000);
        if (cancelled) throw new Error('CANCELLED');

        const duration = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(30, video.duration) : 10;
        const totalFrames = Math.max(1, Math.floor(duration * fps));
        let lastFlipMs = 0;

        for (let i = 0; i < totalFrames; i++) {
          if (cancelled) throw new Error('CANCELLED');
          if (encErr) throw encErr;

          const tSec = Math.min(duration - 0.001, i / fps);
          if (Math.abs(video.currentTime - tSec) > 0.004) {
            const waitSeek = waitVideoEvent(video, 'seeked', 1500);
            video.currentTime = tSec;
            await waitSeek;
          }

          const tMs = (i * 1000) / fps;
          const flipEvery = activeRenderer.glyphMode === 'phrase' ? 520 : 105;
          if (i > 0 && tMs - lastFlipMs >= flipEvery) {
            lastFlipMs = tMs;
            activeRenderer.flipRandomBits();
          }

          activeRenderer.renderSource(video);
          const vf = new root.VideoFrame(exportCanvas, {
            timestamp: i * frameDurationUs,
            duration: frameDurationUs,
          });
          encoder.encode(vf, { keyFrame: i % 48 === 0 });
          vf.close();

          onProgress(Math.min(0.96, (i + 1) / totalFrames));
          if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
          else await waitBackpressure();
        }
      } else {
        // GIF / animated WebP / static image — pure in-memory fast encode!
        const frames = sourceInfo.frames && sourceInfo.frames.length
          ? sourceInfo.frames
          : sourceInfo.staticImage
            ? [{ canvas: sourceInfo.staticImage, delay: 3000 }]
            : null;
        if (!frames || !frames.length) return null;

        const cumEnds = [];
        let loopMs = 0;
        for (let f = 0; f < frames.length; f++) {
          loopMs += Math.max(20, frames[f].delay || 100);
          cumEnds.push(loopMs);
        }

        const repeats = frames.length === 1 ? 1 : Math.max(1, Math.min(6, Math.ceil(2000 / Math.max(100, loopMs))));
        const totalMs = frames.length === 1 ? 3000 : loopMs * repeats;
        const totalFrames = Math.max(1, Math.round((totalMs / 1000) * fps));

        let lastFlipMs = 0;
        let lastFrameIdx = -1;

        for (let i = 0; i < totalFrames; i++) {
          if (cancelled) throw new Error('CANCELLED');
          if (encErr) throw encErr;

          const tMs = (i * 1000) / fps;
          const posMs = loopMs > 0 ? (tMs % loopMs) : 0;
          let frameIdx = 0;
          while (frameIdx + 1 < cumEnds.length && posMs >= cumEnds[frameIdx]) {
            frameIdx++;
          }

          let flipped = false;
          const flipEvery = activeRenderer.glyphMode === 'phrase' ? 520 : 105;
          if (i > 0 && tMs - lastFlipMs >= flipEvery) {
            lastFlipMs = tMs;
            activeRenderer.flipRandomBits();
            flipped = true;
          }

          if (i === 0 || frameIdx !== lastFrameIdx || flipped) {
            lastFrameIdx = frameIdx;
            activeRenderer.renderSource(frames[frameIdx].canvas);
          }

          const vf = new root.VideoFrame(exportCanvas, {
            timestamp: i * frameDurationUs,
            duration: frameDurationUs,
          });
          encoder.encode(vf, { keyFrame: i % 48 === 0 });
          vf.close();

          onProgress(Math.min(0.96, (i + 1) / totalFrames));
          if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
          else await waitBackpressure();
        }
      }

      await encoder.flush();
      try { encoder.close(); } catch (_) {}
      activeVideoEncoder = null;

      if (encErr || !avcC || !samples.length) return null;

      onProgress(0.98);
      const mp4Bytes = root.BitloopMp4Muxer.mux({
        video: { width, height, fps, avcC, samples },
        audio: audioTrack,
      });
      const blob = new Blob([mp4Bytes], { type: 'video/mp4' });
      onProgress(1);
      return { blob, ext: 'mp4', mimeType: 'video/mp4' };
    };

    // Fallback: real-time multi-codec MediaRecorder
    const tryRecordOnce = (canvas, audioTracks, candidate, runLoop, useBitrate) =>
      new Promise((resolve, reject) => {
        if (typeof canvas.captureStream !== 'function') {
          return reject(new Error('Браузер не поддерживает captureStream'));
        }

        const capStream = canvas.captureStream(30);
        activeVideoStream = capStream;

        const tracks = [...capStream.getVideoTracks()];
        if (candidate.includesAudio && audioTracks.length) {
          tracks.push(audioTracks[0]);
        }
        const stream = new MediaStream(tracks);

        const opts = {};
        if (candidate.mimeType) opts.mimeType = candidate.mimeType;
        if (useBitrate) opts.videoBitsPerSecond = 6_000_000;

        let recorder;
        try {
          recorder = new root.MediaRecorder(stream, opts);
        } catch (err) {
          capStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
          activeVideoStream = null;
          return reject(err);
        }
        activeRecorder = recorder;

        let settled = false;
        let errored = false;
        let stopLoop = null;
        const chunks = [];

        const finishReject = (err) => {
          if (settled) return;
          settled = true;
          if (stopLoop) stopLoop();
          if (recorder.state !== 'inactive') {
            try { recorder.stop(); } catch (_) {}
          }
          capStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
          activeVideoStream = null;
          reject(err);
        };

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        recorder.onerror = (e) => {
          errored = true;
          const recErr = e && e.error ? e.error : null;
          const err = new Error(
            recErr ? `${recErr.name || 'Error'}: ${recErr.message || 'Encoding failed'}` : 'Ошибка записи видео'
          );
          console.warn('[Bitloop export] codec failed:', candidate.mimeType || 'default', err.message);
          finishReject(err);
        };

        recorder.onstop = () => {
          capStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
          activeVideoStream = null;
          if (settled || errored) return;
          if (cancelled) return finishReject(new Error('CANCELLED'));
          const finalMime = recorder.mimeType || candidate.mimeType || 'video/mp4';
          const blob = new Blob(chunks, { type: finalMime });
          if (!blob.size) return finishReject(new Error('EMPTY_BLOB'));
          settled = true;
          const ext = finalMime.toLowerCase().includes('webm') ? 'webm' : 'mp4';
          resolve({ blob, ext, mimeType: finalMime });
        };

        try {
          recorder.start();
        } catch (err) {
          return finishReject(err);
        }

        stopLoop = runLoop(() => {
          if (!settled && recorder.state !== 'inactive') {
            try { recorder.stop(); } catch (_) {}
          }
        }, () => errored || settled || cancelled);
      });

    const recordWithFallback = async (canvas, audioTracks, candidates, prepareAttempt, runLoop) => {
      let lastError = null;
      for (let i = 0; i < candidates.length; i++) {
        if (cancelled) throw new Error('CANCELLED');
        const candidate = candidates[i];
        const bitrateModes = candidate.mimeType ? [true, false] : [false];
        for (let b = 0; b < bitrateModes.length; b++) {
          if (cancelled) throw new Error('CANCELLED');
          await prepareAttempt(candidate);
          try {
            return await tryRecordOnce(canvas, audioTracks, candidate, runLoop, bitrateModes[b]);
          } catch (err) {
            if (err && err.message === 'CANCELLED') throw err;
            lastError = err;
            if (!bitrateModes[b] || (err && err.name === 'NotSupportedError')) break;
          }
        }
      }
      throw lastError || new Error('Ошибка записи видео');
    };

    const promise = (async () => {
      const sourceInfo = previewRenderer ? previewRenderer.getExportSource() : null;
      if (!sourceInfo || !sourceInfo.width || !sourceInfo.height) {
        throw new Error('Файл ещё не готов');
      }

      const { width, height } = computeEvenSize(sourceInfo.width, sourceInfo.height, 1080);
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = width;
      exportCanvas.height = height;
      activeCanvas = exportCanvas;
      attachOffscreenCanvas(exportCanvas);

      activeRenderer = new root.BitloopRenderer(exportCanvas, {
        fixedSize: { width, height },
        dpr: 1,
        fillRatio: 0.96,
        highRes: true,
        compact: false,
        customTexts: sourceInfo.customTexts || [],
      });
      activeRenderer.prepareManual(sourceInfo.width, sourceInfo.height);

      // 1. Try blazing fast WebCodecs non-realtime export first
      try {
        const fastRes = await exportFastWebCodecs(sourceInfo, exportCanvas, width, height);
        if (fastRes) {
          cleanup();
          const outName = `${baseNameWithoutExt(file.name)}-bitloop.${fastRes.ext}`;
          triggerDownload(fastRes.blob, outName);
          return { ...fastRes, filename: outName };
        }
      } catch (err) {
        if (err && err.message === 'CANCELLED') throw err;
        console.warn('[Bitloop export] fast WebCodecs skipped:', err && err.message);
      }

      // Close any video element left from fast path before MediaRecorder fallback
      if (activeVideoEncoder) {
        try { activeVideoEncoder.close(); } catch (_) {}
        activeVideoEncoder = null;
      }
      if (activeVideo) {
        try {
          activeVideo.pause();
          activeVideo.removeAttribute('src');
          activeVideo.load();
        } catch (_) {}
        activeVideo = null;
      }
      if (activeVideoUrl) {
        try { URL.revokeObjectURL(activeVideoUrl); } catch (_) {}
        activeVideoUrl = '';
      }

      // 2. MediaRecorder fallback (video)
      if (sourceInfo.kind === 'video') {
        const video = document.createElement('video');
        activeVideo = video;
        activeVideoUrl = URL.createObjectURL(file);
        video.playsInline = true;
        video.preload = 'auto';
        video.loop = false;
        video.muted = true;
        video.src = activeVideoUrl;
        video.load();
        await waitVideoEvent(video, 'loadeddata', 8000);
        if (cancelled) throw new Error('CANCELLED');

        let audioTracks = [];
        try {
          const AudioCtx = root.AudioContext || root.webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            activeAudioCtx = ctx;
            const srcNode = ctx.createMediaElementSource(video);
            const dest = ctx.createMediaStreamDestination();
            srcNode.connect(dest);
            audioTracks = dest.stream.getAudioTracks();
          }
        } catch (_) {
          audioTracks = [];
        }

        const candidates = buildCodecCandidates(audioTracks.length > 0);
        const duration = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(180, video.duration) : 10;

        const prepareVideoAttempt = async (candidate) => {
          if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
          try { video.pause(); } catch (_) {}
          if (video.currentTime > 0.02) {
            video.currentTime = 0;
            await waitVideoEvent(video, 'seeked', 2000);
          }
          if (candidate.includesAudio && activeAudioCtx) {
            video.muted = false;
            video.volume = 1;
            if (activeAudioCtx.state === 'suspended') await activeAudioCtx.resume().catch(() => {});
          } else {
            video.muted = true;
          }
          activeRenderer.renderSource(video);
          onProgress(0);
        };

        const runVideoLoop = (finish, isAborted) => {
          let finished = false;
          let lastFlip = performance.now();
          const startWall = performance.now();
          const onEnded = () => {
            if (finished || isAborted()) return;
            finished = true;
            if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
            onProgress(1);
            window.setTimeout(finish, 80);
          };
          video.addEventListener('ended', onEnded, { once: true });
          const loop = (now) => {
            if (finished || isAborted()) return;
            const flipEvery = activeRenderer.glyphMode === 'phrase' ? 520 : 105;
            if (now - lastFlip >= flipEvery) { lastFlip = now; activeRenderer.flipRandomBits(); }
            if (video.readyState >= 2) activeRenderer.renderSource(video);
            onProgress(Math.min(0.99, Math.max(0, (video.currentTime || 0) / duration)));
            if (video.ended || (now - startWall) > (duration + 2) * 1000) { onEnded(); return; }
            activeRaf = requestAnimationFrame(loop);
          };
          const p = video.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => { video.muted = true; video.play().catch(onEnded); });
          }
          activeRaf = requestAnimationFrame(loop);
          return () => {
            finished = true;
            video.removeEventListener('ended', onEnded);
            if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
            try { video.pause(); } catch (_) {}
          };
        };

        const result = await recordWithFallback(exportCanvas, audioTracks, candidates, prepareVideoAttempt, runVideoLoop);
        cleanup();
        const outName = `${baseNameWithoutExt(file.name)}-bitloop.${result.ext}`;
        triggerDownload(result.blob, outName);
        return { ...result, filename: outName };
      }

      // 3. MediaRecorder fallback (GIF / WebP)
      const candidates = buildCodecCandidates(false);
      const frames = sourceInfo.frames && sourceInfo.frames.length
        ? sourceInfo.frames
        : sourceInfo.staticImage
          ? [{ canvas: sourceInfo.staticImage, delay: 3000 }]
          : null;
      if (!frames || !frames.length) throw new Error('Кадры анимации не найдены');

      const loopMs = frames.reduce((sum, f) => sum + Math.max(20, f.delay || 100), 0);
      const repeats = frames.length === 1 ? 1 : Math.max(1, Math.min(6, Math.ceil(2000 / Math.max(100, loopMs))));
      const totalMs = frames.length === 1 ? 3000 : loopMs * repeats;

      const prepareGifAttempt = async () => {
        if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
        activeRenderer.renderSource(frames[0].canvas);
        onProgress(0);
      };

      const runGifLoop = (finish, isAborted) => {
        const startTime = performance.now();
        let lastTime = startTime;
        let lastFlip = startTime;
        let frameIndex = 0;
        let frameElapsed = 0;
        let finished = false;
        const done = () => {
          if (finished || isAborted()) return;
          finished = true;
          if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
          onProgress(1);
          window.setTimeout(finish, 80);
        };
        const loop = (now) => {
          if (finished || isAborted()) return;
          const dt = Math.min(100, Math.max(0, now - lastTime));
          lastTime = now;
          const elapsed = now - startTime;
          let changed = false;
          const flipEvery = activeRenderer.glyphMode === 'phrase' ? 520 : 105;
          if (now - lastFlip >= flipEvery) { lastFlip = now; activeRenderer.flipRandomBits(); changed = true; }
          if (frames.length > 1) {
            frameElapsed += dt;
            let guard = 0;
            while (frameElapsed >= Math.max(20, frames[frameIndex].delay || 100) && guard < 12) {
              frameElapsed -= Math.max(20, frames[frameIndex].delay || 100);
              frameIndex = (frameIndex + 1) % frames.length;
              changed = true;
              guard++;
            }
          }
          if (changed) activeRenderer.renderSource(frames[frameIndex].canvas);
          onProgress(Math.min(0.99, elapsed / totalMs));
          if (elapsed >= totalMs) { done(); return; }
          activeRaf = requestAnimationFrame(loop);
        };
        activeRaf = requestAnimationFrame(loop);
        return () => {
          finished = true;
          if (activeRaf) { cancelAnimationFrame(activeRaf); activeRaf = 0; }
        };
      };

      const result = await recordWithFallback(exportCanvas, [], candidates, prepareGifAttempt, runGifLoop);
      cleanup();
      const outName = `${baseNameWithoutExt(file.name)}-bitloop.${result.ext}`;
      triggerDownload(result.blob, outName);
      return { ...result, filename: outName };
    })();

    const cancel = () => {
      cancelled = true;
      if (activeVideoEncoder) {
        try { activeVideoEncoder.close(); } catch (_) {}
        activeVideoEncoder = null;
      }
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        try { activeRecorder.stop(); } catch (_) {}
      }
      cleanup();
    };

    return {
      promise: promise.catch((err) => {
        cleanup();
        throw err;
      }),
      cancel,
    };
  }

  root.BitloopExporter = { startExport };
})(window);
