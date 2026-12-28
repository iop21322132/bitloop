/* Pure-JS GIF87a / GIF89a animated frame decoder (universal fallback when ImageDecoder is unavailable) */
(function (root) {
  'use strict';

  function readUint16(bytes, pos) {
    return bytes[pos] | (bytes[pos + 1] << 8);
  }

  function readSubBlocks(bytes, pos) {
    const chunks = [];
    let total = 0;
    while (pos < bytes.length) {
      const size = bytes[pos++];
      if (size === 0) break;
      if (pos + size > bytes.length) {
        const tail = bytes.subarray(pos);
        chunks.push(tail);
        total += tail.length;
        pos = bytes.length;
        break;
      }
      chunks.push(bytes.subarray(pos, pos + size));
      total += size;
      pos += size;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].length;
    }
    return { data: out, nextPos: pos };
  }

  function skipSubBlocks(bytes, pos) {
    while (pos < bytes.length) {
      const size = bytes[pos++];
      if (size === 0) break;
      pos += size;
    }
    return Math.min(pos, bytes.length);
  }

  function lzwDecode(minCodeSize, data, pixelCount) {
    const output = new Uint8Array(pixelCount);
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;

    const prefix = new Int32Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4096);

    let codeSize = minCodeSize + 1;
    let codeMask = (1 << codeSize) - 1;
    let nextCode = eoiCode + 1;
    let prevCode = -1;
    let firstChar = 0;

    let bitBuf = 0;
    let bitCount = 0;
    let bytePos = 0;
    let outPos = 0;

    const reset = () => {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      nextCode = eoiCode + 1;
      prevCode = -1;
    };

    while (outPos < pixelCount) {
      while (bitCount < codeSize) {
        if (bytePos >= data.length) return output;
        bitBuf |= data[bytePos++] << bitCount;
        bitCount += 8;
      }
      let code = bitBuf & codeMask;
      bitBuf >>>= codeSize;
      bitCount -= codeSize;

      if (code === clearCode) {
        reset();
        continue;
      }
      if (code === eoiCode) break;

      if (prevCode === -1) {
        if (code < 4096) {
          output[outPos++] = code;
          firstChar = code;
          prevCode = code;
        }
        continue;
      }

      let inCode = code;
      let sp = 0;

      if (code >= nextCode) {
        if (code > nextCode) break;
        stack[sp++] = firstChar;
        code = prevCode;
      }

      while (code >= clearCode && sp < 4096) {
        stack[sp++] = suffix[code];
        code = prefix[code];
      }
      if (code >= 4096 || sp >= 4096) break;

      firstChar = code;
      stack[sp++] = firstChar;

      for (let i = sp - 1; i >= 0 && outPos < pixelCount; i--) {
        output[outPos++] = stack[i];
      }

      if (nextCode < 4096) {
        prefix[nextCode] = prevCode;
        suffix[nextCode] = firstChar;
        nextCode++;
        if (nextCode === (1 << codeSize) && codeSize < 12) {
          codeSize++;
          codeMask = (1 << codeSize) - 1;
        }
      }

      prevCode = inCode;
    }

    return output;
  }

  function decode(arrayBuffer, options) {
    const opts = options || {};
    const maxSide = opts.maxSide || 220;
    const maxFrames = opts.maxFrames || 600;
    const bytes = new Uint8Array(arrayBuffer);

    if (bytes.length < 13) throw new Error('Invalid GIF buffer');
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (sig !== 'GIF87a' && sig !== 'GIF89a') {
      throw new Error('Not a GIF file');
    }

    const width = readUint16(bytes, 6);
    const height = readUint16(bytes, 8);
    if (!width || !height) throw new Error('Invalid GIF dimensions');

    const packed = bytes[10];
    const hasGct = (packed & 0x80) !== 0;
    const gctSize = 1 << ((packed & 0x07) + 1);
    let pos = 13;

    let gct = null;
    if (hasGct) {
      gct = bytes.subarray(pos, pos + gctSize * 3);
      pos += gctSize * 3;
    }

    const scale = Math.min(1, maxSide / Math.max(width, height));
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(height * scale));

    const compCanvas = document.createElement('canvas');
    compCanvas.width = width;
    compCanvas.height = height;
    const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });

    const patchCanvas = document.createElement('canvas');
    const patchCtx = patchCanvas.getContext('2d');

    const frames = [];
    let gce = { delay: 100, disposal: 0, transparentIndex: -1 };

    while (pos < bytes.length && frames.length < maxFrames) {
      const introducer = bytes[pos++];
      if (introducer === 0x3b) break; // Trailer

      if (introducer === 0x21) {
        // Extension
        const label = bytes[pos++];
        if (label === 0xf9) {
          const blockSize = bytes[pos++];
          if (blockSize >= 4 && pos + blockSize <= bytes.length) {
            const flags = bytes[pos];
            const disposal = (flags >> 2) & 0x07;
            const hasTrans = (flags & 0x01) !== 0;
            const delayCs = readUint16(bytes, pos + 1);
            const transIdx = bytes[pos + 3];
            gce = {
              delay: delayCs <= 1 ? 100 : delayCs * 10,
              disposal,
              transparentIndex: hasTrans ? transIdx : -1,
            };
          }
          pos = skipSubBlocks(bytes, pos + blockSize);
        } else {
          pos = skipSubBlocks(bytes, pos);
        }
        continue;
      }

      if (introducer !== 0x2c) {
        // Unknown byte, stop safely
        break;
      }

      if (pos + 9 > bytes.length) break;
      const left = readUint16(bytes, pos);
      const top = readUint16(bytes, pos + 2);
      const fw = readUint16(bytes, pos + 4);
      const fh = readUint16(bytes, pos + 6);
      const fPacked = bytes[pos + 8];
      pos += 9;

      const hasLct = (fPacked & 0x80) !== 0;
      const interlaced = (fPacked & 0x40) !== 0;
      const lctSize = 1 << ((fPacked & 0x07) + 1);

      let palette = gct;
      if (hasLct) {
        palette = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      if (pos >= bytes.length) break;
      const minCodeSize = bytes[pos++];
      if (minCodeSize > 11) break;

      const sub = readSubBlocks(bytes, pos);
      pos = sub.nextPos;

      if (!fw || !fh || !palette) {
        gce = { delay: 100, disposal: 0, transparentIndex: -1 };
        continue;
      }

      const indices = lzwDecode(minCodeSize, sub.data, fw * fh);

      let prevSnapshot = null;
      if (gce.disposal === 3) {
        prevSnapshot = compCtx.getImageData(left, top, fw, fh);
      }

      patchCanvas.width = fw;
      patchCanvas.height = fh;
      const imgData = patchCtx.createImageData(fw, fh);
      const px = imgData.data;

      const rowOrder = [];
      if (interlaced) {
        const starts = [0, 4, 2, 1];
        const steps = [8, 8, 4, 2];
        for (let pass = 0; pass < 4; pass++) {
          for (let y = starts[pass]; y < fh; y += steps[pass]) {
            rowOrder.push(y);
          }
        }
      }

      const trans = gce.transparentIndex;
      const palEntries = Math.floor(palette.length / 3);
      for (let sy = 0; sy < fh; sy++) {
        const dy = interlaced ? rowOrder[sy] : sy;
        const srcRow = sy * fw;
        const dstRow = dy * fw;
        for (let x = 0; x < fw; x++) {
          const ci = indices[srcRow + x];
          if (ci === trans || ci >= palEntries) continue;
          const o = (dstRow + x) * 4;
          const p = ci * 3;
          px[o] = palette[p];
          px[o + 1] = palette[p + 1];
          px[o + 2] = palette[p + 2];
          px[o + 3] = 255;
        }
      }

      patchCtx.putImageData(imgData, 0, 0);
      compCtx.drawImage(patchCanvas, left, top);

      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = outW;
      frameCanvas.height = outH;
      const fCtx = frameCanvas.getContext('2d');
      fCtx.imageSmoothingEnabled = true;
      fCtx.drawImage(compCanvas, 0, 0, outW, outH);

      frames.push({ canvas: frameCanvas, delay: gce.delay });

      if (gce.disposal === 2) {
        compCtx.clearRect(left, top, fw, fh);
      } else if (gce.disposal === 3 && prevSnapshot) {
        compCtx.putImageData(prevSnapshot, left, top);
      }

      gce = { delay: 100, disposal: 0, transparentIndex: -1 };
    }

    if (!frames.length) throw new Error('No GIF frames decoded');
    return { width, height, frames };
  }

  root.BitloopGifDecoder = { decode };
})(window);
