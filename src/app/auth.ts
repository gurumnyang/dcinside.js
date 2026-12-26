import { createHash } from 'node:crypto';
import type { AppDeviceCredentials } from '../types';
import { makeCheckinBody, parseCheckinBody } from './checkin';
import { AppApiError, asString, firstPacket, readPacket, delay } from './wire';

const PACKAGE = 'com.dcinside.app.android';
const VERSION_CODE = '100228';
const VERSION_NAME = '5.3.44';
const SIGNATURE = '5rJxRKJ2YLHgBgj6RdMZBl2X0KcftUuMoXVug0bsKd0=';
const FCM = {
  appId: '1:477369754343:android:d2ffdd960120a207727842',
  apiKey: 'AIzaSyDcbVof_4Bi2GwJ1H8NjSwSTaMPPZeCE38',
  project: 'dcinside-b3f40',
  sender: '477369754343',
  cert: '43BD70DFC365EC1749F0424D28174DA44EE7659D',
  firebaseClient: 'H4sIAAAAAAAA_6tWykhNLCpJSk0sKVayio7VUSpLLSrOzM9TslIyUqoFAFyivEQfAAAA',
  appNameHash: 'R1dAH9Ui7M-ynoznwBdw01tLxhI',
  info: 'g4IHbGFOdmkToOhBO1boBVxFgO7Wuhk',
  gmsVersion: '254932038',
};
const APP_ID_TTL_MS = 11 * 60 * 60 * 1000;

type Request = (url: string, init?: RequestInit) => Promise<Response>;

export class AppAuth {
  private credentials: AppDeviceCredentials;
  private pendingToken?: Promise<string>;
  private pendingAppId?: Promise<string>;

  constructor(private readonly request: Request, credentials?: AppDeviceCredentials) {
    this.credentials = credentials ? { ...credentials } : { clientToken: '' };
  }

  exportCredentials(): AppDeviceCredentials | null {
    return this.credentials.clientToken ? { ...this.credentials } : null;
  }

  get issuedAt(): number { return this.credentials.appIdIssuedAt || 0; }

  async clientToken(): Promise<string> {
    if (this.credentials.clientToken) return this.credentials.clientToken;
    if (!this.pendingToken) {
      this.pendingToken = this.issueClientToken().finally(() => { this.pendingToken = undefined; });
    }
    return this.pendingToken;
  }

  async appId(): Promise<string> {
    const { appId, appIdIssuedAt } = this.credentials;
    if (appId && appIdIssuedAt && Date.now() - appIdIssuedAt < APP_ID_TTL_MS) return appId;
    if (!this.pendingAppId) {
      this.pendingAppId = this.issueAppId().finally(() => { this.pendingAppId = undefined; });
    }
    return this.pendingAppId;
  }

  async refreshAppId(observed?: string, settleMs = 5500): Promise<string> {
    // Another concurrent request may already have replaced the ID.
    if (observed && this.credentials.appId && observed !== this.credentials.appId) return this.credentials.appId;
    const age = Date.now() - this.issuedAt;
    if (this.credentials.appId && age < settleMs) {
      await delay(settleMs - age);
      return this.credentials.appId;
    }
    this.credentials.appId = null;
    this.credentials.appIdIssuedAt = null;
    return this.appId();
  }

  private async issueAppId(): Promise<string> {
    const [token, checkResponse] = await Promise.all([
      this.clientToken(),
      this.request('https://json2.dcinside.com/json0/app_check_A_rina_new.php'),
    ]);
    const check = await readPacket(checkResponse);
    if (typeof check.date !== 'string' || !check.date) throw new AppApiError('앱 체크 응답에 date가 없습니다.', checkResponse.status);
    const valueToken = createHash('sha256').update(`dcArdchk_${check.date}`, 'utf8').digest('hex');
    const response = await this.request('https://msign.dcinside.com/auth/mobile_app_verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        value_token: valueToken,
        signature: SIGNATURE,
        pkg: PACKAGE,
        vCode: VERSION_CODE,
        vName: VERSION_NAME,
        client_token: token,
      }),
    });
    const packet = await readPacket(response);
    const rawId = asString(packet.app_id);
    if (!rawId || rawId.startsWith('F:')) {
      const detail = rawId.startsWith('F:') ? rawId.slice(2) : asString(packet.cause);
      const cause = detail.replace(/\b(?:command|peer id)=.*$/i, '').trim().slice(0, 100);
      throw new AppApiError(`앱 ID 발급이 거절되었습니다${cause ? `: ${cause}` : '.'}`, response.status, cause);
    }
    const id = rawId.replace(/^S:/, '');
    this.credentials.appId = id;
    this.credentials.appIdIssuedAt = Date.now();
    return id;
  }

  private async issueClientToken(): Promise<string> {
    const [device, installation] = await Promise.all([this.ensureCheckin(), this.firebaseInstallation()]);
    const fields = new URLSearchParams({
      'X-subtype': FCM.sender,
      sender: FCM.sender,
      'X-scope': '*',
      'X-app_ver': VERSION_CODE,
      'X-osv': '36',
      'X-cliv': 'fcm-24.0.2',
      'X-gmsv': FCM.gmsVersion,
      'X-appid': this.credentials.fid || '',
      'X-Goog-Firebase-Installations-Auth': installation,
      'X-gmp_app_id': FCM.appId,
      'X-firebase-app-name-hash': FCM.appNameHash,
      'X-app_ver_name': VERSION_NAME,
      app: PACKAGE,
      device: device.androidId!,
      app_ver: VERSION_CODE,
      info: FCM.info,
      gcm_ver: FCM.gmsVersion,
      plat: '0',
      cert: FCM.cert,
      target_ver: '36',
    });
    const response = await this.request('https://android.apis.google.com/c2dm/register3', {
      method: 'POST',
      headers: {
        Authorization: `AidLogin ${device.androidId}:${device.securityToken}`,
        app: PACKAGE,
        gcm_ver: FCM.gmsVersion,
        app_ver: VERSION_CODE,
        'User-Agent': `com.google.android.gms/${FCM.gmsVersion} (Linux; U; Android 16; ko_KR; SM-S928N; Build/BP4A.251205.006)`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: fields,
    });
    const registration = new URLSearchParams(await response.text());
    const token = registration.get('token');
    if (!response.ok || !token) throw new AppApiError('FCM 기기 등록에 실패했습니다.', response.status);
    this.credentials.clientToken = token;
    return token;
  }

  private async ensureCheckin(): Promise<AppDeviceCredentials> {
    if (this.credentials.androidId && this.credentials.securityToken) return this.credentials;
    const response = await this.request('https://android.clients.google.com/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-protobuf' },
      body: new Uint8Array(makeCheckinBody()),
    });
    if (!response.ok) throw new AppApiError('Android 기기 등록에 실패했습니다.', response.status);
    Object.assign(this.credentials, parseCheckinBody(Buffer.from(await response.arrayBuffer())));
    return this.credentials;
  }

  private async firebaseInstallation(): Promise<string> {
    const response = await this.request(`https://firebaseinstallations.googleapis.com/v1/projects/${FCM.project}/installations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Android-Package': PACKAGE,
        'X-Android-Cert': FCM.cert,
        'x-firebase-client': FCM.firebaseClient,
        'x-goog-api-key': FCM.apiKey,
        'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 16; SM-S928N Build/BP4A.251205.006)',
      },
      body: JSON.stringify({
        appId: FCM.appId,
        authVersion: 'FIS_v2',
        sdkVersion: 'a:18.0.0',
        ...(this.credentials.fid ? { fid: this.credentials.fid } : {}),
        ...(this.credentials.refreshToken ? { refreshToken: this.credentials.refreshToken } : {}),
      }),
    });
    if (!response.ok) throw new AppApiError('Firebase 설치 등록에 실패했습니다.', response.status);
    const packet = firstPacket(await response.json());
    const authToken = asString(packet.authToken?.token);
    if (!packet.fid || !packet.refreshToken || !authToken) throw new AppApiError('Firebase 설치 등록 응답이 불완전합니다.', response.status);
    this.credentials.fid = String(packet.fid);
    this.credentials.refreshToken = String(packet.refreshToken);
    return authToken;
  }
}
