/* Minimal pure-JS faststart ISO BMFF (MP4) muxer for WebCodecs H.264 (avc1) + optional AAC (mp4a) */
(function (root) {
  'use strict';

  function u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, false);
    return b;
  }

  function u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v & 0xffff, false);
    return b;
  }

  function ascii(str) {
    const b = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0x7f;
    return b;
  }

  function concat(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], off);
      off += parts[i].length;
    }
    return out;
  }

  function box(type, children) {
    const body = Array.isArray(children) ? concat(children) : children;
    return concat([u32(body.length + 8), ascii(type), body]);
  }

  function fullBox(type, version, flags, payload) {
    const vf = new Uint8Array(4);
    vf[0] = version & 0xff;
    vf[1] = (flags >>> 16) & 0xff;
    vf[2] = (flags >>> 8) & 0xff;
    vf[3] = flags & 0xff;
    const body = Array.isArray(payload) ? concat([vf, ...payload]) : concat([vf, payload]);
    return box(type, body);
  }

  function buildStts(deltas) {
    const runs = [];
    for (let i = 0; i < deltas.length; i++) {
      const d = Math.max(1, Math.round(deltas[i]));
      if (runs.length && runs[runs.length - 1].delta === d) {
        runs[runs.length - 1].count++;
      } else {
        runs.push({ count: 1, delta: d });
      }
    }
    const parts = [u32(runs.length)];
    for (let i = 0; i < runs.length; i++) {
      parts.push(u32(runs[i].count), u32(runs[i].delta));
    }
    return fullBox('stts', 0, 0, parts);
  }

  function buildStss(samples) {
    const sync = [];
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].key) sync.push(i + 1);
    }
    if (!sync.length) sync.push(1);
    const parts = [u32(sync.length)];
    for (let i = 0; i < sync.length; i++) parts.push(u32(sync[i]));
    return fullBox('stss', 0, 0, parts);
  }

  function buildStsc() {
    // 1 sample per chunk
    return fullBox('stsc', 0, 0, [u32(1), u32(1), u32(1), u32(1)]);
  }

  function buildStsz(samples) {
    const parts = [u32(0), u32(samples.length)];
    for (let i = 0; i < samples.length; i++) parts.push(u32(samples[i].data.length));
    return fullBox('stsz', 0, 0, parts);
  }

  function buildStco(offsets) {
    const parts = [u32(offsets.length)];
    for (let i = 0; i < offsets.length; i++) parts.push(u32(offsets[i]));
    return fullBox('stco', 0, 0, parts);
  }

  function buildDinf() {
    const urlBox = fullBox('url ', 0, 1, new Uint8Array(0));
    const dref = fullBox('dref', 0, 0, [u32(1), urlBox]);
    return box('dinf', [dref]);
  }

  function buildHdlr(handlerType, name) {
    const nameBytes = concat([ascii(name), new Uint8Array([0])]);
    return fullBox('hdlr', 0, 0, [
      u32(0),
      ascii(handlerType),
      new Uint8Array(12),
      nameBytes,
    ]);
  }

  function identityMatrix() {
    return concat([
      u32(0x00010000), u32(0), u32(0),
      u32(0), u32(0x00010000), u32(0),
      u32(0), u32(0), u32(0x40000000),
    ]);
  }

  function desc(tag, body) {
    return concat([new Uint8Array([tag, body.length]), body]);
  }

  function buildEsds(audioSpecificConfig, bitrate) {
    const br = bitrate || 128000;
    const decSpec = desc(0x05, audioSpecificConfig);
    const decConfig = desc(
      0x04,
      concat([
        new Uint8Array([0x40, 0x15, 0x00, 0x00, 0x00]),
        u32(br),
        u32(br),
        decSpec,
      ])
    );
    const slConfig = desc(0x06, new Uint8Array([0x02]));
    const esDesc = desc(0x03, concat([u16(2), new Uint8Array([0x00]), decConfig, slConfig]));
    return fullBox('esds', 0, 0, esDesc);
  }

  function buildVideoTrack(cfg, trackId, movieDurationMs, chunkOffsets) {
    const { width, height, avcC, samples, deltas, trackDuration } = cfg;
    const avcCBox = box('avcC', avcC);
    const avc1 = box('avc1', [
      new Uint8Array(6),
      u16(1),
      new Uint8Array(16),
      u16(width),
      u16(height),
      u32(0x00480000),
      u32(0x00480000),
      u32(0),
      u16(1),
      new Uint8Array(32),
      u16(0x0018),
      u16(0xffff),
      avcCBox,
    ]);
    const stsd = fullBox('stsd', 0, 0, [u32(1), avc1]);
    const stbl = box('stbl', [
      stsd,
      buildStts(deltas),
      buildStss(samples),
      buildStsc(),
      buildStsz(samples),
      buildStco(chunkOffsets),
    ]);
    const minf = box('minf', [
      fullBox('vmhd', 0, 1, new Uint8Array(8)),
      buildDinf(),
      stbl,
    ]);
    const mdhd = fullBox('mdhd', 0, 0, [
      u32(0), u32(0),
      u32(cfg.timescale),
      u32(trackDuration),
      u16(0x55c4),
      u16(0),
    ]);
    const mdia = box('mdia', [mdhd, buildHdlr('vide', 'VideoHandler'), minf]);
    const tkhd = fullBox('tkhd', 0, 3, [
      u32(0), u32(0),
      u32(trackId),
      u32(0),
      u32(movieDurationMs),
      new Uint8Array(8),
      u16(0), u16(0),
      u16(0), u16(0),
      identityMatrix(),
      u32((width << 16) >>> 0),
      u32((height << 16) >>> 0),
    ]);
    return box('trak', [tkhd, mdia]);
  }

  function buildAudioTrack(cfg, trackId, movieDurationMs, chunkOffsets) {
    const { sampleRate, channels, asc, bitrate, samples, deltas, trackDuration } = cfg;
    const esds = buildEsds(asc, bitrate);
    const mp4a = box('mp4a', [
      new Uint8Array(6),
      u16(1),
      new Uint8Array(8),
      u16(channels),
      u16(16),
      new Uint8Array(4),
      u32(((sampleRate & 0xffff) << 16) >>> 0),
      esds,
    ]);
    const stsd = fullBox('stsd', 0, 0, [u32(1), mp4a]);
    const stbl = box('stbl', [
      stsd,
      buildStts(deltas),
      buildStsc(),
      buildStsz(samples),
      buildStco(chunkOffsets),
    ]);
    const minf = box('minf', [
      fullBox('smhd', 0, 0, new Uint8Array(4)),
      buildDinf(),
      stbl,
    ]);
    const mdhd = fullBox('mdhd', 0, 0, [
      u32(0), u32(0),
      u32(sampleRate),
      u32(trackDuration),
      u16(0x55c4),
      u16(0),
    ]);
    const mdia = box('mdia', [mdhd, buildHdlr('soun', 'SoundHandler'), minf]);
    const tkhd = fullBox('tkhd', 0, 3, [
      u32(0), u32(0),
      u32(trackId),
      u32(0),
      u32(movieDurationMs),
      new Uint8Array(8),
      u16(0), u16(0),
      u16(0x0100), u16(0),
      identityMatrix(),
      u32(0),
      u32(0),
    ]);
    return box('trak', [tkhd, mdia]);
  }

  function buildMvhd(movieDurationMs, nextTrackId) {
    return fullBox('mvhd', 0, 0, [
      u32(0), u32(0),
      u32(1000),
      u32(movieDurationMs),
      u32(0x00010000),
      u16(0x0100),
      new Uint8Array(10),
      identityMatrix(),
      new Uint8Array(24),
      u32(nextTrackId),
    ]);
  }

  function computeDeltas(samples, timescale, fallbackDelta) {
    const deltas = new Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      if (i + 1 < samples.length) {
        const diffUs = samples[i + 1].timestamp - samples[i].timestamp;
        deltas[i] = Math.max(1, Math.round((diffUs * timescale) / 1_000_000));
      } else if (samples[i].duration && samples[i].duration > 0) {
        deltas[i] = Math.max(1, Math.round((samples[i].duration * timescale) / 1_000_000));
      } else {
        deltas[i] = Math.max(1, fallbackDelta);
      }
    }
    const total = deltas.reduce((a, b) => a + b, 0);
    return { deltas, total };
  }

  function mux(input) {
    const video = input.video;
    const audio = input.audio && input.audio.samples && input.audio.samples.length ? input.audio : null;

    const vTimescale = 90000;
    const vFallback = Math.round(vTimescale / (video.fps || 25));
    const vTiming = computeDeltas(video.samples, vTimescale, vFallback);
    const vDurMs = Math.max(1, Math.round((vTiming.total * 1000) / vTimescale));

    let aTiming = null;
    let aDurMs = 0;
    if (audio) {
      const aFallback = 1024;
      aTiming = computeDeltas(audio.samples, audio.sampleRate, aFallback);
      aDurMs = Math.max(1, Math.round((aTiming.total * 1000) / audio.sampleRate));
    }

    const movieDurationMs = Math.max(vDurMs, aDurMs);
    const nextTrackId = audio ? 3 : 2;

    const ftyp = box('ftyp', [
      ascii('isom'),
      u32(512),
      ascii('isom'),
      ascii('iso2'),
      ascii('avc1'),
      ascii('mp41'),
    ]);

    const vCfg = {
      width: video.width,
      height: video.height,
      avcC: video.avcC,
      samples: video.samples,
      deltas: vTiming.deltas,
      timescale: vTimescale,
      trackDuration: vTiming.total,
    };

    const aCfg = audio
      ? {
          sampleRate: audio.sampleRate,
          channels: audio.channels,
          asc: audio.asc,
          bitrate: audio.bitrate || 128000,
          samples: audio.samples,
          deltas: aTiming.deltas,
          trackDuration: aTiming.total,
        }
      : null;

    // Pass 1: measure moov size with placeholder zero stco offsets
    const zeroV = new Array(video.samples.length).fill(0);
    const zeroA = audio ? new Array(audio.samples.length).fill(0) : null;
    const tracksDummy = [buildVideoTrack(vCfg, 1, movieDurationMs, zeroV)];
    if (audio) tracksDummy.push(buildAudioTrack(aCfg, 2, movieDurationMs, zeroA));
    const moovDummy = box('moov', [buildMvhd(movieDurationMs, nextTrackId), ...tracksDummy]);

    const mdatDataStart = ftyp.length + moovDummy.length + 8;

    // Pass 2: compute exact absolute byte offsets inside mdat
    const mdatParts = [];
    let cursor = mdatDataStart;
    const vOffsets = new Array(video.samples.length);
    for (let i = 0; i < video.samples.length; i++) {
      vOffsets[i] = cursor;
      mdatParts.push(video.samples[i].data);
      cursor += video.samples[i].data.length;
    }

    const aOffsets = audio ? new Array(audio.samples.length) : null;
    if (audio) {
      for (let i = 0; i < audio.samples.length; i++) {
        aOffsets[i] = cursor;
        mdatParts.push(audio.samples[i].data);
        cursor += audio.samples[i].data.length;
      }
    }

    const tracks = [buildVideoTrack(vCfg, 1, movieDurationMs, vOffsets)];
    if (audio) tracks.push(buildAudioTrack(aCfg, 2, movieDurationMs, aOffsets));
    const moov = box('moov', [buildMvhd(movieDurationMs, nextTrackId), ...tracks]);
    const mdat = box('mdat', mdatParts);

    return concat([ftyp, moov, mdat]);
  }

  root.BitloopMp4Muxer = { mux };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { mux };
  }
})(typeof window !== 'undefined' ? window : globalThis);
