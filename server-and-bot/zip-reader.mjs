import zlib from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CEN_SIGNATURE = 0x02014b50;
const LOC_SIGNATURE = 0x04034b50;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Проверяет безопасность пути внутри ZIP-архива (защита от Zip Slip).
 */
export function sanitizeZipEntryPath(rawName) {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw new Error('Пустое имя файла внутри ZIP-архива');
  }
  if (rawName.includes('\0')) {
    throw new Error('Нулевой байт в имени файла внутри ZIP-архива');
  }
  const normalized = rawName.replace(/\\/g, '/');
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split('/').some((seg) => seg === '..')
  ) {
    throw new Error(`Опасный путь в ZIP-архиве (Zip Slip заблокирован): ${rawName}`);
  }
  return normalized.replace(/^\.\//, '');
}

function findEndOfCentralDirectory(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      return i;
    }
  }
  return -1;
}

/**
 * Безопасная распаковка ZIP-буфера в памяти на встроенном node:zlib
 * с защитой от Zip Slip, Zip Bomb, битого CRC32 и внешних симлинков.
 */
export function extractSafeZip(
  zipBuffer,
  {
    maxEntries = 24,
    maxTotalUncompressedBytes = 30 * 1024 * 1024,
    maxSingleFileBytes = 15 * 1024 * 1024,
    maxCompressionRatio = 120,
  } = {},
) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Файл не является корректным ZIP-архивом');
  }

  const eocdOffset = findEndOfCentralDirectory(zipBuffer);
  if (eocdOffset < 0) {
    throw new Error('Не найден заголовок Central Directory (повреждённый ZIP)');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > maxEntries) {
    throw new Error(
      `Слишком много файлов в ZIP-архиве (${totalEntries}, максимум ${maxEntries})`,
    );
  }
  if (
    centralDirOffset === 0xffffffff ||
    centralDirSize === 0xffffffff ||
    centralDirOffset + centralDirSize > eocdOffset
  ) {
    throw new Error('ZIP64 или повреждённая структура Central Directory не поддерживается');
  }

  const files = new Map();
  let ptr = centralDirOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > zipBuffer.length || zipBuffer.readUInt32LE(ptr) !== CEN_SIGNATURE) {
      throw new Error('Повреждённая запись Central Directory в ZIP-архиве');
    }

    const flags = zipBuffer.readUInt16LE(ptr + 8);
    const method = zipBuffer.readUInt16LE(ptr + 10);
    const expectedCrc = zipBuffer.readUInt32LE(ptr + 16);
    const compressedSize = zipBuffer.readUInt32LE(ptr + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(ptr + 24);
    const fileNameLen = zipBuffer.readUInt16LE(ptr + 28);
    const extraLen = zipBuffer.readUInt16LE(ptr + 30);
    const commentLen = zipBuffer.readUInt16LE(ptr + 32);
    const externalAttrs = zipBuffer.readUInt32LE(ptr + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(ptr + 42);

    if (flags & 0x01) {
      throw new Error('Зашифрованные паролем ZIP-архивы не принимаются');
    }

    const rawName = zipBuffer
      .subarray(ptr + 46, ptr + 46 + fileNameLen)
      .toString('utf8');
    ptr += 46 + fileNameLen + extraLen + commentLen;

    // Пропускаем директории и служебные файлы macOS
    const safePath = sanitizeZipEntryPath(rawName);
    if (
      !safePath ||
      safePath.endsWith('/') ||
      safePath.startsWith('__MACOSX/') ||
      safePath.endsWith('.DS_Store')
    ) {
      continue;
    }

    // Блокировка Unix-симлинков (S_IFLNK = 0o120000)
    const unixMode = (externalAttrs >>> 16) & 0xf000;
    if (unixMode === 0xa000) {
      throw new Error(`Симлинки внутри ZIP запрещены: ${safePath}`);
    }

    if (uncompressedSize > maxSingleFileBytes) {
      throw new Error(
        `Файл "${safePath}" в архиве превышает лимит (${uncompressedSize} байт > ${maxSingleFileBytes} байт)`,
      );
    }

    if (compressedSize > 0 && uncompressedSize / compressedSize > maxCompressionRatio) {
      throw new Error(
        `Подозрение на Zip Bomb в файле "${safePath}" (коэффициент сжатия > ${maxCompressionRatio}x)`,
      );
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalUncompressedBytes) {
      throw new Error(
        `Суммарный размер распакованного архива превышает лимит ${Math.round(maxTotalUncompressedBytes / 1024 / 1024)} МБ`,
      );
    }

    if (
      localHeaderOffset + 30 > zipBuffer.length ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== LOC_SIGNATURE
    ) {
      throw new Error(`Повреждённый Local Header файла "${safePath}"`);
    }

    const locNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const locExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + locNameLen + locExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > zipBuffer.length) {
      throw new Error(`Неожиданный конец ZIP-архива на файле "${safePath}"`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let content;
    if (method === 0) {
      content = Buffer.from(compressedSlice);
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressedSlice, {
        maxOutputLength: Math.min(maxSingleFileBytes, uncompressedSize + 64),
      });
    } else {
      throw new Error(
        `Неподдерживаемый метод сжатия ZIP (${method}) для файла "${safePath}". Используйте обычный Deflate/Store`,
      );
    }

    if (content.length !== uncompressedSize) {
      throw new Error(`Несовпадение размера после распаковки "${safePath}"`);
    }

    const actualCrc = crc32(content);
    if (actualCrc !== expectedCrc) {
      throw new Error(`Ошибка контрольной суммы CRC32 в файле "${safePath}"`);
    }

    files.set(safePath, content);
  }

  return files;
}

/**
 * Утилита сборки минимального ZIP-буфера в памяти (для автотестов и экспорта).
 */
export function buildSimpleZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(sanitizeZipEntryPath(name), 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const compressed = zlib.deflateRawSync(rawBuf);
    const entryCrc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOC_SIGNATURE, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(entryCrc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CEN_SIGNATURE, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(entryCrc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, compressed);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}
