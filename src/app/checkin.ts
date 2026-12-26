import { randomBytes } from 'node:crypto';

// Android checkin uses protobuf without a published schema in this package.
// Only the fields needed for device registration are encoded here.
function varint(value: bigint): Buffer {
  const out: number[] = [];
  do {
    let part = Number(value & 0x7fn);
    value >>= 7n;
    if (value) part |= 0x80;
    out.push(part);
  } while (value);
  return Buffer.from(out);
}

function integerField(number: number, value: bigint | number): Buffer {
  return Buffer.concat([varint(BigInt(number * 8)), varint(BigInt(value))]);
}

function bytesField(number: number, value: Buffer | string): Buffer {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  return Buffer.concat([varint(BigInt(number * 8 + 2)), varint(BigInt(data.length)), data]);
}

export function makeCheckinBody(): Buffer {
  const fingerprint = 'samsung/e2sxxx/e2s:16/BP4A.251205.006/S928NKSU5AYE1:user/release-keys';
  const model = 'SM-S928N';
  const device = 'e2s';
  const build = Buffer.concat([
    bytesField(1, fingerprint), bytesField(2, device), integerField(3, 0),
    bytesField(4, fingerprint), bytesField(6, 'samsung'),
    integerField(7, Date.now()), bytesField(9, device), integerField(10, 36),
    bytesField(11, model), bytesField(12, 'samsung'), bytesField(13, device),
  ]);
  const deviceCheckin = Buffer.concat([bytesField(1, build), integerField(2, 0), bytesField(8, 'WIFI::')]);
  const digits = [...randomBytes(14)].map(byte => String(byte % 10)).join('');
  return Buffer.concat([
    integerField(1, 0), integerField(2, 0), integerField(3, 3),
    bytesField(4, deviceCheckin), bytesField(5, model), bytesField(6, 'ko_KR'),
    integerField(7, BigInt(Date.now()) * 1000n + BigInt(randomBytes(2).readUInt16BE() % 1000)),
    bytesField(9, randomBytes(6).toString('hex')), bytesField(10, digits),
    bytesField(12, 'Asia/Seoul'), integerField(14, 3),
    bytesField(15, '71Q6Rn2DDZl1zPDVaaeEHItd'), bytesField(19, 'wifi'),
    integerField(20, 0), integerField(22, 0),
  ]);
}

function readVarint(data: Buffer, start: number): { value: bigint; next: number } {
  let value = 0n;
  let shift = 0n;
  for (let at = start; at < data.length && shift <= 63n; at++) {
    const part = data[at];
    value |= BigInt(part & 0x7f) << shift;
    if (!(part & 0x80)) return { value, next: at + 1 };
    shift += 7n;
  }
  throw new Error('Android checkin 응답의 protobuf varint가 올바르지 않습니다.');
}

export function parseCheckinBody(data: Buffer): { androidId: string; securityToken: string } {
  let at = 0;
  let androidId: string | undefined;
  let securityToken: string | undefined;
  while (at < data.length) {
    const key = readVarint(data, at);
    at = key.next;
    const field = Number(key.value >> 3n);
    const wire = Number(key.value & 7n);
    if (wire === 0) {
      at = readVarint(data, at).next;
    } else if (wire === 1) {
      if (at + 8 > data.length) throw new Error('Android checkin 응답이 잘렸습니다.');
      if (field === 7) androidId = data.readBigUInt64LE(at).toString();
      if (field === 8) securityToken = data.readBigUInt64LE(at).toString();
      at += 8;
    } else if (wire === 2) {
      const length = readVarint(data, at);
      at = length.next + Number(length.value);
    } else if (wire === 5) {
      at += 4;
    } else {
      throw new Error(`Android checkin 응답의 wire type ${wire}은 지원되지 않습니다.`);
    }
    if (at > data.length) throw new Error('Android checkin 응답이 잘렸습니다.');
  }
  if (!androidId || !securityToken) throw new Error('Android checkin 응답에 기기 인증값이 없습니다.');
  return { androidId, securityToken };
}
