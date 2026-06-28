// [개발명세서 - 공통] 맵 구성요소 (장애물, 다리, 워프게이트, 시작/끝점) 바이너리 직렬화/역직렬화 코덱
// 첫 1바이트는 비트마스크/플래그로서 대형 퍼즐 여부(1인 경우 2바이트 인덱스, 0인 경우 1바이트 인덱스)를 판단하며,
// 순서대로 1D 인덱스들로 인코딩하여 SQLite Bytes 필드에 초고속 적재를 수행함.

export function encodeIndices(indices: number[], isLarge: boolean): Uint8Array {
  const byteSize = isLarge ? 2 : 1;
  const buffer = new Uint8Array(1 + indices.length * byteSize);
  buffer[0] = isLarge ? 1 : 0;
  const view = new DataView(buffer.buffer);
  for (let i = 0; i < indices.length; i++) {
    if (isLarge) {
      view.setUint16(1 + i * 2, indices[i], true); // Little Endian
    } else {
      view.setUint8(1 + i, indices[i]);
    }
  }
  return buffer;
}

export function decodeIndices(buffer: Uint8Array): number[] {
  if (buffer.length === 0) return [];
  const flags = buffer[0];
  const isLarge = (flags & 1) === 1;
  const byteSize = isLarge ? 2 : 1;
  const count = Math.floor((buffer.length - 1) / byteSize);
  const indices: number[] = [];
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  for (let i = 0; i < count; i++) {
    if (isLarge) {
      indices.push(view.getUint16(1 + i * 2, true));
    } else {
      indices.push(view.getUint8(1 + i));
    }
  }
  return indices;
}

export function encode2DPoints(points: [number, number][], width: number, height: number): Uint8Array {
  const isLarge = width * height >= 256;
  const indices = points.map(([y, x]) => y * width + x);
  return encodeIndices(indices, isLarge);
}

export function decode2DPoints(buffer: Uint8Array, width: number): [number, number][] {
  const indices = decodeIndices(buffer);
  return indices.map((idx) => [Math.floor(idx / width), idx % width]);
}

export function encodeEndpoints(endpoints: { start: [number, number]; end: [number, number] }[], width: number, height: number): Uint8Array {
  const isLarge = width * height >= 256;
  const byteSize = isLarge ? 2 : 1;
  const buffer = new Uint8Array(1 + endpoints.length * 2 * byteSize);
  buffer[0] = isLarge ? 1 : 0;
  const view = new DataView(buffer.buffer);
  for (let i = 0; i < endpoints.length; i++) {
    const s1d = endpoints[i].start[0] * width + endpoints[i].start[1];
    const e1d = endpoints[i].end[0] * width + endpoints[i].end[1];
    if (isLarge) {
      view.setUint16(1 + i * 4, s1d, true);
      view.setUint16(1 + i * 4 + 2, e1d, true);
    } else {
      view.setUint8(1 + i * 2, s1d);
      view.setUint8(1 + i * 2 + 1, e1d);
    }
  }
  return buffer;
}

export function decodeEndpoints(buffer: Uint8Array, width: number): { start: [number, number]; end: [number, number] }[] {
  if (buffer.length === 0) return [];
  const flags = buffer[0];
  const isLarge = (flags & 1) === 1;
  const byteSize = isLarge ? 2 : 1;
  const count = Math.floor((buffer.length - 1) / (2 * byteSize));
  const endpoints: { start: [number, number]; end: [number, number] }[] = [];
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  for (let i = 0; i < count; i++) {
    let s1d = 0;
    let e1d = 0;
    if (isLarge) {
      s1d = view.getUint16(1 + i * 4, true);
      e1d = view.getUint16(1 + i * 4 + 2, true);
    } else {
      s1d = view.getUint8(1 + i * 2);
      e1d = view.getUint8(1 + i * 2 + 1);
    }
    endpoints.push({
      start: [Math.floor(s1d / width), s1d % width],
      end: [Math.floor(e1d / width), e1d % width],
    });
  }
  return endpoints;
}

export function encodeWarps(warps: { cell_a: [number, number]; cell_b: [number, number] }[], width: number, height: number): Uint8Array {
  const isLarge = width * height >= 256;
  const byteSize = isLarge ? 2 : 1;
  const buffer = new Uint8Array(1 + warps.length * 2 * byteSize);
  buffer[0] = isLarge ? 1 : 0;
  const view = new DataView(buffer.buffer);
  for (let i = 0; i < warps.length; i++) {
    const a1d = warps[i].cell_a[0] * width + warps[i].cell_a[1];
    const b1d = warps[i].cell_b[0] * width + warps[i].cell_b[1];
    if (isLarge) {
      view.setUint16(1 + i * 4, a1d, true);
      view.setUint16(1 + i * 4 + 2, b1d, true);
    } else {
      view.setUint8(1 + i * 2, a1d);
      view.setUint8(1 + i * 2 + 1, b1d);
    }
  }
  return buffer;
}

export function decodeWarps(buffer: Uint8Array, width: number): { cell_a: [number, number]; cell_b: [number, number] }[] {
  if (buffer.length === 0) return [];
  const flags = buffer[0];
  const isLarge = (flags & 1) === 1;
  const byteSize = isLarge ? 2 : 1;
  const count = Math.floor((buffer.length - 1) / (2 * byteSize));
  const warps: { cell_a: [number, number]; cell_b: [number, number] }[] = [];
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  for (let i = 0; i < count; i++) {
    let a1d = 0;
    let b1d = 0;
    if (isLarge) {
      a1d = view.getUint16(1 + i * 4, true);
      b1d = view.getUint16(1 + i * 4 + 2, true);
    } else {
      a1d = view.getUint8(1 + i * 2);
      b1d = view.getUint8(1 + i * 2 + 1);
    }
    warps.push({
      cell_a: [Math.floor(a1d / width), a1d % width],
      cell_b: [Math.floor(b1d / width), b1d % width],
    });
  }
  return warps;
}
