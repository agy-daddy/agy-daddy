'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DEFAULT_MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024; // 256MB

/**
 * 解析 IEEE 1003.1 PAX 扩展头记录（格式: `<length> <keyword>=<value>\n`）
 * @param {Buffer} buf
 * @returns {Record<string, string>}
 */
function parsePaxRecords(buf) {
  const records = Object.create(null);
  let pos = 0;
  while (pos < buf.length) {
    const spaceIdx = buf.indexOf(0x20, pos);
    if (spaceIdx === -1) break;
    let validDigits = spaceIdx > pos;
    for (let i = pos; i < spaceIdx; i++) {
      if (buf[i] < 0x30 || buf[i] > 0x39) {
        validDigits = false;
        break;
      }
    }
    if (!validDigits) break;
    const recLen = parseInt(buf.subarray(pos, spaceIdx).toString('ascii'), 10);
    if (!Number.isFinite(recLen) || recLen <= spaceIdx - pos + 1 || pos + recLen > buf.length) {
      break;
    }
    const recEnd = pos + recLen;
    const contentEnd = buf[recEnd - 1] === 0x0a ? recEnd - 1 : recEnd;
    const eqIdx = buf.indexOf(0x3d, spaceIdx + 1);
    if (eqIdx !== -1 && eqIdx < contentEnd) {
      const key = buf.subarray(spaceIdx + 1, eqIdx).toString('utf8');
      const value = buf.subarray(eqIdx + 1, contentEnd).toString('utf8');
      records[key] = value;
    }
    pos = recEnd;
  }
  return records;
}

/**
 * 零依赖 ustar/PAX/GNU tar.gz 解包器（用于 npm tarball 安装，无第三方运行时依赖）
 */
function parseTarBuffer(buf) {
  const entries = [];
  let offset = 0;
  let paxNext = null;
  let gnuLongName = null;
  let gnuLongLink = null;

  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512);
    // 连续全零块表示归档结束
    let isZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        isZero = false;
        break;
      }
    }
    if (isZero) break;

    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefixRaw = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const linkNameRaw = header.subarray(157, 257).toString('utf8').replace(/\0.*$/, '');
    const sizeOctal = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const typeFlag = String.fromCharCode(header[156] || 48);
    const size = sizeOctal ? parseInt(sizeOctal, 8) : 0;
    const fullName = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw;

    offset += 512;
    if (!Number.isFinite(size) || size < 0 || offset + size > buf.length) {
      throw new Error(`Invalid or truncated tar entry size for ${fullName || '<unnamed>'}`);
    }
    const data = buf.subarray(offset, offset + size);
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;

    if (typeFlag === 'g') {
      // 全局 PAX 扩展头中的 path 等不作用于具体文件条目
      continue;
    }
    if (typeFlag === 'x') {
      const rec = parsePaxRecords(data);
      if (typeof rec.path === 'string' || typeof rec.linkpath === 'string') {
        paxNext = {
          ...(paxNext || {}),
          ...(typeof rec.path === 'string' ? { path: rec.path } : {}),
          ...(typeof rec.linkpath === 'string' ? { linkpath: rec.linkpath } : {})
        };
      }
      continue;
    }
    if (typeFlag === 'L') {
      gnuLongName = data.toString('utf8').replace(/\0.*$/, '');
      continue;
    }
    if (typeFlag === 'K') {
      gnuLongLink = data.toString('utf8').replace(/\0.*$/, '');
      continue;
    }

    const effectiveName = (paxNext && paxNext.path !== undefined)
      ? paxNext.path
      : (gnuLongName !== null ? gnuLongName : fullName);
    const effectiveLinkName = (paxNext && paxNext.linkpath !== undefined)
      ? paxNext.linkpath
      : (gnuLongLink !== null ? gnuLongLink : linkNameRaw);
    paxNext = null;
    gnuLongName = null;
    gnuLongLink = null;

    entries.push({
      name: effectiveName,
      type: typeFlag,
      data,
      ...(effectiveLinkName ? { linkname: effectiveLinkName } : {})
    });
  }
  return entries;
}

function extractTarGzToDir(tgzBuffer, destDir, options = {}) {
  const strip = Number.isInteger(options.strip) ? options.strip : 1;
  const maxOutputLength = Number.isInteger(options.maxOutputLength) && options.maxOutputLength > 0
    ? options.maxOutputLength
    : DEFAULT_MAX_UNCOMPRESSED_BYTES;
  let gunzipped;
  try {
    gunzipped = zlib.gunzipSync(tgzBuffer, { maxOutputLength });
  } catch (err) {
    if (err && (err.code === 'ERR_BUFFER_TOO_LARGE' || /Cannot create a Buffer larger than/i.test(err.message || ''))) {
      const limitErr = new Error(`Tarball uncompressed size exceeds limit (${maxOutputLength} bytes)`);
      limitErr.code = 'TARBALL_UNCOMPRESSED_TOO_LARGE';
      throw limitErr;
    }
    throw err;
  }
  const entries = parseTarBuffer(gunzipped);
  const resolvedDest = path.resolve(destDir);
  fs.mkdirSync(resolvedDest, { recursive: true });

  let extracted = 0;
  for (const ent of entries) {
    if (ent.name.includes('\0')) {
      throw new Error(`Unsafe path traversal in tarball entry: ${ent.name}`);
    }
    const cleanParts = ent.name.split(/[\\/]/).filter((p) => p && p !== '.');
    if (cleanParts.some((p) => p === '..')) {
      throw new Error(`Unsafe path traversal in tarball entry: ${ent.name}`);
    }
    const stripped = strip > 0 ? cleanParts.slice(strip) : cleanParts;
    if (!stripped.length) continue;

    const target = path.resolve(resolvedDest, ...stripped);
    if (!target.startsWith(resolvedDest + path.sep) && target !== resolvedDest) {
      throw new Error(`Tarball entry escaped destination: ${ent.name}`);
    }
    if (ent.type === '5') {
      fs.mkdirSync(target, { recursive: true });
    } else if (ent.type === '0' || ent.type === '\0') {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, ent.data);
      extracted++;
    }
  }
  return { ok: true, extracted };
}

function createTarGzBuffer(fileMap, rootPrefix = 'package') {
  const blocks = [];
  for (const [relPath, content] of Object.entries(fileMap)) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const name = `${rootPrefix}/${relPath}`;
    const header = Buffer.alloc(512, 0);
    header.write(name.slice(0, 100), 0, 'utf8');
    header.write('0000644\0', 100, 'utf8');
    header.write('0000000\0', 108, 'utf8');
    header.write('0000000\0', 116, 'utf8');
    header.write(buf.length.toString(8).padStart(11, '0') + '\0', 124, 'utf8');
    header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136, 'utf8');
    header.fill(' ', 148, 156);
    header.write('0', 156, 'utf8');
    header.write('ustar\0', 257, 'utf8');
    header.write('00', 263, 'utf8');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'utf8');
    blocks.push(header, buf);
    const rem = buf.length % 512;
    if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
  }
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

module.exports = {
  DEFAULT_MAX_UNCOMPRESSED_BYTES,
  parsePaxRecords,
  parseTarBuffer,
  extractTarGzToDir,
  createTarGzBuffer
};
