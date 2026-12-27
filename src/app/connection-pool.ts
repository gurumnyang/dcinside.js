import * as http2 from 'node:http2';
import * as https from 'node:https';
import type { Socket } from 'node:net';

const IDLE_MS = 5 * 60 * 1000;

type Entry = {
  session: http2.ClientHttp2Session;
  ready: Promise<boolean>;
  users: number;
  idle?: NodeJS.Timeout;
};

const sessions = new Map<string, Entry>();

/** OkHttp의 기본 5분 유휴 연결 보관에 맞춘 공유 HTTPS 연결. */
export const appHttpsAgent = new https.Agent({ keepAlive: true, maxFreeSockets: 5, timeout: IDLE_MS });

export class H2UnavailableError extends Error {}

/** 프로세스 종료나 로컬 전송 테스트에서 열린 유휴 연결을 정리한다. */
export function closeAppConnections(): void {
  for (const [origin, entry] of sessions) {
    forget(origin, entry);
    entry.session.close();
  }
  appHttpsAgent.destroy();
}

function forget(origin: string, entry: Entry): void {
  if (sessions.get(origin) === entry) sessions.delete(origin);
  if (entry.idle) clearTimeout(entry.idle);
}

function create(origin: string): Entry {
  const session = http2.connect(origin, { ALPNProtocols: ['h2', 'http/1.1'] });
  const entry: Entry = {
    session, users: 0,
    ready: new Promise<boolean>((resolve, reject) => {
      session.once('connect', () => resolve(!origin.startsWith('https:') || session.alpnProtocol === 'h2'));
      session.once('error', reject);
    }),
  };
  session.on('error', () => forget(origin, entry));
  session.once('close', () => forget(origin, entry));
  session.once('goaway', () => {
    forget(origin, entry);
    // 진행 중인 스트림이 끝나고 Node가 소켓에 FIN을 보낸 뒤에도 상대가 연결을
    // 닫지 않을 수 있다. 이때는 프로세스 종료를 막지 않고 1초 뒤 정리한다.
    session.socket.once('finish', function (this: Socket) {
      this.unref();
      this.setTimeout(1000, () => this.destroy());
    });
    session.close();
  });
  sessions.set(origin, entry);
  return entry;
}

function release(origin: string, entry: Entry): void {
  entry.users--;
  // 연결을 기다리다 취소한 경우 다음 요청은 새로 연결한다.
  // 이미 같은 연결을 기다리는 요청은 마지막 사용자가 떠날 때까지 보호한다.
  if (entry.session.connecting) {
    forget(origin, entry);
    if (entry.users === 0) entry.session.destroy();
    return;
  }
  if (entry.users !== 0) return;
  if (entry.session.closed || entry.session.destroyed) return;
  if (sessions.get(origin) !== entry) {
    // 풀에서 제외된 뒤 뒤늦게 연결에 성공한 세션이다.
    entry.session.close();
    return;
  }
  entry.session.unref();
  entry.idle = setTimeout(() => {
    forget(origin, entry);
    entry.session.close();
  }, IDLE_MS);
  entry.idle.unref();
}

/** 호출자가 스트림을 쓰는 동안 세션을 유지하고 완료 후 유휴 풀로 돌린다. */
export async function acquireH2(origin: string, signal?: AbortSignal | null): Promise<{ session: http2.ClientHttp2Session; release: () => void } | null> {
  if (signal?.aborted) throw signal.reason || new Error('요청이 취소되었습니다.');
  let entry = sessions.get(origin);
  if (!entry || entry.session.closed || entry.session.destroyed) entry = create(origin);
  if (entry.idle) clearTimeout(entry.idle);
  entry.users++;
  entry.session.ref();
  let released = false;
  const done = () => {
    if (released) return;
    released = true;
    release(origin, entry);
  };
  try {
    const available = await new Promise<boolean>((resolve, reject) => {
      const abort = () => reject(signal?.reason || new Error('요청이 취소되었습니다.'));
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      entry.ready.then(value => {
        signal?.removeEventListener('abort', abort);
        resolve(value);
      }, error => {
        signal?.removeEventListener('abort', abort);
        reject(new H2UnavailableError(String(error)));
      });
    });
    if (!available) {
      forget(origin, entry);
      entry.session.close();
      done();
      return null;
    }
    return { session: entry.session, release: done };
  } catch (error) {
    done();
    throw error;
  }
}
