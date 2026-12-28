/**
 * Generador compacto de Código QR en SVG (100% local, sin APIs externas)
 * Soporta URLs en modo Byte (Versiones 1 a 10, nivel de corrección L, hasta 271 bytes)
 */
(function (global) {
  'use strict';

  // Tablas GF(256) con polinomio primitivo 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsCompute(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const factor = res[i];
      if (factor !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], factor);
        }
      }
    }
    return res.slice(data.length);
  }

  // [version, totalCodewords, ecPerBlock, blocksG1, dataPerBlockG1, blocksG2, dataPerBlockG2, alignCoords]
  const VERSIONS_L = [
    null,
    [1, 26, 7, 1, 19, 0, 0, []],
    [2, 44, 10, 1, 34, 0, 0, [6, 18]],
    [3, 70, 15, 1, 55, 0, 0, [6, 22]],
    [4, 100, 20, 1, 80, 0, 0, [6, 26]],
    [5, 134, 26, 1, 108, 0, 0, [6, 30]],
    [6, 172, 18, 2, 68, 0, 0, [6, 34]],
    [7, 196, 20, 2, 78, 0, 0, [6, 22, 38]],
    [8, 242, 24, 2, 97, 0, 0, [6, 24, 42]],
    [9, 292, 30, 2, 116, 0, 0, [6, 26, 46]],
    [10, 346, 18, 2, 68, 2, 69, [6, 28, 50]],
  ];

  // Format info bits para ECC-L (01) + Mask 0..7 (con BCH + máscara 0x5412)
  const FORMAT_BITS_L = [
    0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
  ];

  // Version info bits para versiones 7..10
  const VERSION_BITS = {
    7: 0x07c94,
    8: 0x085bc,
    9: 0x09a99,
    10: 0x0a4d3,
  };

  function encodeQR(text) {
    const bytes = new TextEncoder().encode(text);
    let spec = null;
    for (let v = 1; v < VERSIONS_L.length; v++) {
      const s = VERSIONS_L[v];
      const dataCap = s[3] * s[4] + s[5] * s[6];
      const headerBytes = v < 10 ? 2 : 3;
      if (bytes.length + headerBytes <= dataCap) {
        spec = s;
        break;
      }
    }
    if (!spec) throw new Error('URL demasiado larga para el QR.');

    const [ver, , ecPerBlock, b1, d1, b2, d2, align] = spec;
    const totalData = b1 * d1 + b2 * d2;
    const size = ver * 4 + 17;

    // 1. Construir flujo de bits (Mode 0100 = Byte)
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, ver < 10 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);
    // Terminator + padding to byte boundary
    const maxBits = totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let k = 0; k < 8; k++) byte = (byte << 1) | bits[i + k];
      dataBytes.push(byte);
    }
    const padBytes = [0xec, 0x11];
    let pIdx = 0;
    while (dataBytes.length < totalData) {
      dataBytes.push(padBytes[pIdx++ % 2]);
    }

    // 2. Dividir en bloques y calcular Reed-Solomon
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < b1; i++) {
      const blk = new Uint8Array(dataBytes.slice(offset, offset + d1));
      offset += d1;
      dataBlocks.push(blk);
      ecBlocks.push(rsCompute(blk, ecPerBlock));
    }
    for (let i = 0; i < b2; i++) {
      const blk = new Uint8Array(dataBytes.slice(offset, offset + d2));
      offset += d2;
      dataBlocks.push(blk);
      ecBlocks.push(rsCompute(blk, ecPerBlock));
    }

    // 3. Intercalar codewords
    const finalBytes = [];
    const maxDataLen = Math.max(d1, d2);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const blk of ecBlocks) finalBytes.push(blk[i]);
    }

    // 4. Construir matriz
    const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setMod(r, c, dark, func = true) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mat[r][c] = dark ? 1 : 0;
      if (func) isFunc[r][c] = 1;
    }

    function drawFinder(r, c) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setMod(rr, cc, inBox && (border || center), true);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setMod(6, i, i % 2 === 0, true);
      setMod(i, 6, i % 2 === 0, true);
    }

    // Alignment patterns
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) {
          continue;
        }
        const ar = align[i], ac = align[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setMod(ar + dr, ac + dc, dark, true);
          }
        }
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setMod(8, i, false, true);
      if (!isFunc[i][8]) setMod(i, 8, false, true);
    }
    for (let i = size - 8; i < size; i++) {
      setMod(8, i, false, true);
      setMod(i, 8, false, true);
    }
    setMod(size - 8, 8, true, true);

    // Version info (>= 7)
    if (ver >= 7) {
      const vBits = VERSION_BITS[ver];
      for (let i = 0; i < 18; i++) {
        const dark = ((vBits >>> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setMod(r, c, dark, true);
        setMod(c, r, dark, true);
      }
    }

    // 5. Colocar bits en zigzag con máscara 0: (r + c) % 2 === 0
    const maskId = 0;
    let bitIndex = 0;
    const totalBits = finalBytes.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let v = 0; v < size; v++) {
        const r = upward ? size - 1 - v : v;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (bitIndex < totalBits) {
            bit = (finalBytes[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
            bitIndex++;
          }
          if ((r + c) % 2 === 0) bit ^= 1;
          mat[r][c] = bit;
        }
      }
    }

    // 6. Escribir Format Info (ECC-L, mask 0)
    const fmt = FORMAT_BITS_L[maskId];
    for (let i = 0; i <= 5; i++) setMod(8, i, ((fmt >>> (14 - i)) & 1) === 1, true);
    setMod(8, 7, ((fmt >>> 8) & 1) === 1, true);
    setMod(8, 8, ((fmt >>> 7) & 1) === 1, true);
    setMod(7, 8, ((fmt >>> 6) & 1) === 1, true);
    for (let i = 0; i <= 5; i++) setMod(5 - i, 8, ((fmt >>> (5 - i)) & 1) === 1, true);

    for (let i = 0; i <= 6; i++) setMod(size - 1 - i, 8, ((fmt >>> (14 - i)) & 1) === 1, true);
    for (let i = 0; i <= 7; i++) setMod(8, size - 8 + i, ((fmt >>> (7 - i)) & 1) === 1, true);

    return mat;
  }

  global.createQrSvg = function (text, quietZone = 4) {
    const mat = encodeQR(text);
    const n = mat.length;
    const total = n + quietZone * 2;
    let d = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mat[r][c] === 1) {
          d += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="220" height="220" shape-rendering="crispEdges" role="img" aria-label="Código QR de acceso"><rect width="100%" height="100%" fill="#ffffff"/><path d="${d}" fill="#0b1320"/></svg>`;
  };
})(typeof window !== 'undefined' ? window : globalThis);
