/* =====================================================================
   Pure-JS Export Helpers:
   1. Embed pHYs DPI chunk into PNG blobs (so print apps see exact DPI)
   2. Encode 8-bit grayscale uncompressed TIFF with DPI tags (.tif)
   100 % client-side · Zero dependencies
   ===================================================================== */

(function (global) {
  "use strict";

  const CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    CRC_TABLE[n] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  /**
   * Inserts a pHYs chunk right after IHDR into a PNG Blob so printers and
   * layout apps recognize the exact physical DPI (e.g. 300 or 600 DPI).
   */
  async function setPngDpi(pngBlob, dpi) {
    const safeDpi = Math.max(72, Math.min(2400, Math.round(dpi || 300)));
    const ppm = Math.round(safeDpi / 0.0254); // pixels per meter
    const src = new Uint8Array(await pngBlob.arrayBuffer());

    // Validate PNG signature
    if (
      src.length < 33 ||
      src[0] !== 137 || src[1] !== 80 || src[2] !== 78 || src[3] !== 71 ||
      src[4] !== 13 || src[5] !== 10 || src[6] !== 26 || src[7] !== 10
    ) {
      return pngBlob;
    }

    // Remove existing pHYs chunks if present while copying
    const chunks = [];
    chunks.push(src.subarray(0, 8)); // PNG signature

    let offset = 8;
    let physInserted = false;
    while (offset + 8 <= src.length) {
      const view = new DataView(src.buffer, src.byteOffset + offset, 4);
      const len = view.getUint32(0, false);
      const type = String.fromCharCode(
        src[offset + 4], src[offset + 5], src[offset + 6], src[offset + 7]
      );
      const total = 12 + len;
      if (offset + total > src.length) break;

      if (type !== "pHYs") {
        chunks.push(src.subarray(offset, offset + total));
      }

      if (type === "IHDR" && !physInserted) {
        const physChunk = new Uint8Array(21); // 4 len + 4 type + 9 data + 4 crc
        const pv = new DataView(physChunk.buffer);
        pv.setUint32(0, 9, false);
        physChunk[4] = 112; // p
        physChunk[5] = 72;  // H
        physChunk[6] = 89;  // Y
        physChunk[7] = 115; // s
        pv.setUint32(8, ppm, false);  // X pixels per unit
        pv.setUint32(12, ppm, false); // Y pixels per unit
        physChunk[16] = 1;            // unit = meter
        const crc = crc32(physChunk.subarray(4, 17));
        pv.setUint32(17, crc, false);
        chunks.push(physChunk);
        physInserted = true;
      }

      offset += total;
    }

    return new Blob(chunks, { type: "image/png" });
  }

  /**
   * Encodes an RGBA ImageData buffer as an uncompressed 8-bit grayscale TIFF
   * (PhotometricInterpretation = BlackIsZero) with embedded X/Y DPI tags.
   */
  function encodeGrayscaleTiff(grayBytes, width, height, dpi) {
    const safeDpi = Math.max(72, Math.min(2400, Math.round(dpi || 300)));
    const w = width >>> 0;
    const h = height >>> 0;
    const pixelCount = w * h;
    if (grayBytes.length < pixelCount) {
      throw new Error("TIFF-Puffer zu klein.");
    }

    // Little-endian classic TIFF layout:
    // 0..7    Header (8 bytes)
    // 8..165  IFD (2 + 12*12 + 4 = 150 bytes) -> padded to 160 bytes (ends at 168)
    // 168..175 XResolution rational (8 bytes)
    // 176..183 YResolution rational (8 bytes)
    // 184..    8-bit grayscale pixel strip
    const numEntries = 12;
    const ifdOffset = 8;
    const ifdSize = 2 + numEntries * 12 + 4;
    const xResOffset = ifdOffset + ifdSize;
    const yResOffset = xResOffset + 8;
    const stripOffset = yResOffset + 8;

    const totalBytes = stripOffset + pixelCount;
    const buf = new ArrayBuffer(totalBytes);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);

    // Header: II (little endian), magic 42, IFD offset
    u8[0] = 0x49; // I
    u8[1] = 0x49; // I
    dv.setUint16(2, 42, true);
    dv.setUint32(4, ifdOffset, true);

    let ptr = ifdOffset;
    dv.setUint16(ptr, numEntries, true);
    ptr += 2;

    function writeEntry(tag, type, count, valueOrOffset) {
      dv.setUint16(ptr, tag, true);
      dv.setUint16(ptr + 2, type, true);
      dv.setUint32(ptr + 4, count, true);
      if (type === 3 && count === 1) {
        dv.setUint16(ptr + 8, valueOrOffset, true);
        dv.setUint16(ptr + 10, 0, true);
      } else {
        dv.setUint32(ptr + 8, valueOrOffset, true);
      }
      ptr += 12;
    }

    // Tags must be strictly ascending
    writeEntry(254, 4, 1, 0);            // NewSubfileType
    writeEntry(256, 4, 1, w);            // ImageWidth
    writeEntry(257, 4, 1, h);            // ImageLength
    writeEntry(258, 3, 1, 8);            // BitsPerSample = 8
    writeEntry(259, 3, 1, 1);            // Compression = None
    writeEntry(262, 3, 1, 1);            // PhotometricInterpretation = BlackIsZero
    writeEntry(273, 4, 1, stripOffset);  // StripOffsets
    writeEntry(277, 3, 1, 1);            // SamplesPerPixel = 1
    writeEntry(278, 4, 1, h);            // RowsPerStrip
    writeEntry(279, 4, 1, pixelCount);   // StripByteCounts
    writeEntry(282, 5, 1, xResOffset);   // XResolution (RATIONAL)
    writeEntry(283, 5, 1, yResOffset);   // YResolution (RATIONAL)

    // Next IFD = 0
    dv.setUint32(ptr, 0, true);

    // Rational DPI values (dpi / 1)
    dv.setUint32(xResOffset, safeDpi, true);
    dv.setUint32(xResOffset + 4, 1, true);
    dv.setUint32(yResOffset, safeDpi, true);
    dv.setUint32(yResOffset + 4, 1, true);

    // Pixel data
    u8.set(grayBytes.subarray(0, pixelCount), stripOffset);

    return new Blob([buf], { type: "image/tiff" });
  }

  /**
   * Builds a minimal, standards-compliant STORE (uncompressed) ZIP Blob
   * from an array of { name: string, data: Uint8Array | ArrayBuffer }.
   * Zero dependencies; ideal for PNG/JPG/TIFF tile bundles in mobile browsers.
   */
  function createZipBlob(files) {
    const encoder = new TextEncoder();
    const entries = files.map((file) => {
      const nameBytes = encoder.encode(file.name);
      const dataBytes =
        file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
      return {
        nameBytes,
        dataBytes,
        crc: crc32(dataBytes),
        offset: 0,
      };
    });

    const parts = [];
    let offset = 0;

    // Local file headers + payloads
    for (const e of entries) {
      e.offset = offset;
      const header = new Uint8Array(30 + e.nameBytes.length);
      const dv = new DataView(header.buffer);
      dv.setUint32(0, 0x04034b50, true); // Local file header signature
      dv.setUint16(4, 20, true);         // Version needed (2.0)
      dv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
      dv.setUint16(8, 0, true);          // Compression: STORE (0)
      dv.setUint16(10, 0, true);         // Mod time
      dv.setUint16(12, 0x5421, true);    // Mod date
      dv.setUint32(14, e.crc, true);     // CRC-32
      dv.setUint32(18, e.dataBytes.length, true); // Compressed size
      dv.setUint32(22, e.dataBytes.length, true); // Uncompressed size
      dv.setUint16(26, e.nameBytes.length, true); // Filename length
      dv.setUint16(28, 0, true);         // Extra field length
      header.set(e.nameBytes, 30);

      parts.push(header, e.dataBytes);
      offset += header.length + e.dataBytes.length;
    }

    // Central directory headers
    const cdStart = offset;
    let cdSize = 0;
    for (const e of entries) {
      const cd = new Uint8Array(46 + e.nameBytes.length);
      const dv = new DataView(cd.buffer);
      dv.setUint32(0, 0x02014b50, true); // Central directory signature
      dv.setUint16(4, 20, true);         // Version made by
      dv.setUint16(6, 20, true);         // Version needed
      dv.setUint16(8, 0x0800, true);     // UTF-8 flag
      dv.setUint16(10, 0, true);         // STORE
      dv.setUint16(12, 0, true);         // Mod time
      dv.setUint16(14, 0x5421, true);    // Mod date
      dv.setUint32(16, e.crc, true);
      dv.setUint32(20, e.dataBytes.length, true);
      dv.setUint32(24, e.dataBytes.length, true);
      dv.setUint16(28, e.nameBytes.length, true);
      dv.setUint16(30, 0, true);
      dv.setUint16(32, 0, true);
      dv.setUint16(34, 0, true);
      dv.setUint16(36, 0, true);
      dv.setUint32(38, 0, true);
      dv.setUint32(42, e.offset, true);
      cd.set(e.nameBytes, 46);

      parts.push(cd);
      cdSize += cd.length;
    }

    // End of central directory record
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, cdStart, true);
    edv.setUint16(20, 0, true);
    parts.push(eocd);

    return new Blob(parts, { type: "application/zip" });
  }

  global.CyanoExport = { setPngDpi, encodeGrayscaleTiff, createZipBlob };
})(window);
