import * as cheerio from 'cheerio';
import type {
  AppApiClientOptions, AppCreateCommentOptions, AppCreatePostOptions, AppLoginOptions, AppLoginResult,
  AppDeleteCommentOptions, AppDeletePostOptions, AppDeviceCredentials,
  AppComments, AppGetCommentsOptions, MobileCreateCommentResult, MobileCreatePostResult,
  MobileDeleteCommentResult, MobileDeletePostResult, AppPost, PostInfo,
} from '../types';
import { AppAuth } from './auth';
import { appFetch } from './transport';
import { AppApiError, AppPacket, appEncode, asNumber, asString, delay, failed, packetMessage, readPacket } from './wire';

const APP_HOST = 'https://app.dcinside.com';
const UPLOAD_HOST = 'https://upload.dcinside.com';
const LOGIN_HOST = 'https://msign.dcinside.com';

function nonempty(value: unknown, name: string): string {
  const text = asString(value).trim();
  if (!text) throw new Error(`${name}은(는) 필수입니다.`);
  return text;
}

function guestPassword(value: unknown): string {
  const password = asString(value);
  if (password.length < 2 || password.trim() !== password) throw new Error('password는 양끝 공백 없이 2자 이상이어야 합니다.');
  return password;
}

function parseMemo(html: string) {
  let $ = cheerio.load(html);
  // 실제 태그가 있으면 본문 속 &lt;br&gt; 같은 예시는 텍스트로 유지한다.
  if (!$('body').children().length && /&lt;\/?(?:p|div|span|br|a|img|li|strong|b|i|em|u|ul|ol|blockquote|font)\b/i.test(html)) {
    $ = cheerio.load($('body').text());
  }
  const images = $('img[src]').map((_, element) => $(element).attr('src')).get().filter(Boolean) as string[];
  $('br, p, div, li').after('\n');
  const content = $('body').text().replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { content, images };
}

function encodeTextBlock(text: string): string {
  const escaped = text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const html = `<div>${escaped.replace(/ {2}/g, ' &nbsp;').replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;').replace(/\r?\n/g, '<br>')}</div>`;
  return appEncode(html).replace(/%0A/g, '\n');
}

function resultId(packet: AppPacket): string | undefined {
  const value = asString(packet.cause);
  return /^\d+$/.test(value) ? value : undefined;
}

function serverResult(packet: AppPacket): boolean {
  return !failed(packet) && (packet.result === true || packet.result === 1 || packet.result === 'true' || packet.result === '1');
}

function serverFlag(value: unknown): boolean {
  return value === true || value === 1 || ['true', '1', 'Y', 'y'].includes(String(value));
}

function writeFailure(error: unknown) {
  if (error instanceof AppApiError) {
    return { success: false, responseStatus: error.status, message: error.message };
  }
  return { success: false, responseStatus: 0, message: '서버 응답을 받지 못했습니다.' };
}

type Guest = { nickname: string; password: string };
type WriteResponse = { packet: AppPacket; status: number };

/** 공식 안드로이드 앱 5.3.44의 요청 경로를 사용하는 별도 클라이언트. */
export class AppApiClient {
  private readonly fetcher: typeof fetch;
  private readonly auth: AppAuth;
  private readonly timeoutMs: number;
  private readonly settleMs: number;
  private guest?: Guest;
  private account?: { userId: string; userNo?: string };

  constructor(options: AppApiClientOptions = {}) {
    this.fetcher = options.fetch || appFetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.settleMs = options.appIdSettleMs ?? 5500;
    if (this.settleMs < 0 || !Number.isFinite(this.settleMs)) throw new Error('appIdSettleMs는 0 이상의 숫자여야 합니다.');
    this.auth = new AppAuth(this.request.bind(this), options.credentials);
  }

  useAnonymous(nickname: string, password: string): this {
    this.guest = { nickname: nonempty(nickname, 'nickname'), password: guestPassword(password) };
    this.account = undefined;
    return this;
  }

  clearAnonymous(): this { this.guest = undefined; return this; }

  getAccount(): { userId: string; userNo?: string } | null { return this.account ? { ...this.account } : null; }

  /** 로컬 계정 상태만 지웁니다. 서버 토큰을 폐기하는 로그아웃 API는 아닙니다. */
  clearAccount(): this { this.account = undefined; return this; }

  async login(options: AppLoginOptions): Promise<AppLoginResult> {
    const userId = nonempty(options?.userId, 'userId');
    const password = asString(options?.password);
    if (!password) throw new Error('password은(는) 필수입니다.');
    this.account = undefined;
    const fields = new URLSearchParams({
      user_id: userId,
      user_pw: password,
      mode: 'login_normal',
      client_token: await this.auth.clientToken(),
    });
    if (options.otpCode) {
      fields.set('otp_num', options.otpCode);
      fields.set('auth_mode', 'otp');
    }
    if (options.captcha) {
      fields.set('rand_code', options.captcha.key);
      fields.set('captcha_code', options.captcha.code);
    }
    const response = await this.request(`${LOGIN_HOST}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: fields,
    });
    const packet = await readPacket(response);
    const otpRequired = serverFlag(packet.is_otp);
    const captchaRequired = serverFlag(packet.is_bot);
    const success = serverResult(packet) && !otpRequired && !captchaRequired;
    const result: AppLoginResult = {
      success,
      responseStatus: response.status,
      ...(success ? {} : {
        message: packetMessage(packet),
        otpRequired,
        captchaRequired,
      }),
    };
    if (success) {
      this.account = { userId: asString(packet.user_id) || userId, ...(packet.user_no !== undefined ? { userNo: asString(packet.user_no) } : {}) };
      this.guest = undefined;
      result.userId = this.account.userId;
      result.userNo = this.account.userNo;
    }
    return result;
  }

  exportCredentials(): AppDeviceCredentials | null { return this.auth.exportCredentials(); }

  ensureAppId(): Promise<string> { return this.auth.appId(); }

  refreshAppId(): Promise<string> { return this.auth.refreshAppId(undefined, this.settleMs); }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers({ 'User-Agent': 'dcinside.app', Referer: 'http://www.dcinside.com' });
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    return this.fetcher(url, {
      ...init,
      headers,
      signal: init.signal || AbortSignal.timeout(this.timeoutMs),
    });
  }

  private async get(path: string, fields: Record<string, string | number | undefined>): Promise<AppPacket> {
    let id = await this.auth.appId();
    for (let attempt = 0; attempt < 2; attempt++) {
      const target = new URL(path, APP_HOST);
      for (const [key, value] of Object.entries({ ...fields, app_id: id })) {
        if (value !== undefined) target.searchParams.set(key, String(value));
      }
      const redirect = new URL('/api/redirect.php', APP_HOST);
      redirect.searchParams.set('hash', Buffer.from(target.toString(), 'utf8').toString('base64'));
      const response = await this.request(redirect.toString());
      const packet = await readPacket(response);
      if (asString(packet.cause) === 'certification' && attempt === 0) {
        id = await this.auth.refreshAppId(id, this.settleMs);
        continue;
      }
      if (failed(packet)) throw new AppApiError(packetMessage(packet), response.status, asString(packet.cause));
      return packet;
    }
    throw new AppApiError('앱 ID 인증이 반복해서 거절되었습니다.', 200, 'certification');
  }

  private async post(path: string, fields: Record<string, string | number | undefined>, id: string): Promise<WriteResponse> {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...fields, app_id: id })) {
      if (value !== undefined) body.append(key, String(value));
    }
    const response = await this.request(path, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    return { packet: await readPacket(response), status: response.status };
  }

  private async writePost(fields: Record<string, string | number | undefined>, id: string): Promise<WriteResponse> {
    const body = new FormData();
    for (const [key, value] of Object.entries({ ...fields, app_id: id })) {
      if (value !== undefined) body.append(key, String(value));
    }
    const response = await this.request(`${UPLOAD_HOST}/_app_write_api.php`, { method: 'POST', body });
    return { packet: await readPacket(response), status: response.status };
  }

  private async waitForWrite(): Promise<string> {
    const id = await this.auth.appId();
    const remaining = this.settleMs - (Date.now() - this.auth.issuedAt);
    if (remaining > 0) await delay(remaining);
    return id;
  }

  private guestFor(nickname?: string, password?: string): Guest {
    return {
      nickname: nonempty(nickname ?? this.guest?.nickname, 'nickname'),
      password: guestPassword(password ?? this.guest?.password),
    };
  }

  private writerFor(nickname?: string, password?: string): { userId: string; guest?: never } | { userId?: never; guest: Guest } {
    if (nickname === undefined && password === undefined && this.account) return { userId: this.account.userId };
    return { guest: this.guestFor(nickname, password) };
  }

  async getPostList(options: { galleryId: string; page: number; boardType?: 'all' | 'recommend' | 'notice' }): Promise<PostInfo[]> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const page = options?.page;
    if (!Number.isInteger(page) || page < 1) throw new Error('page는 1 이상의 정수여야 합니다.');
    const packet = await this.get('/api/gall_list_new.php', {
      id: galleryId, page,
      confirm_id: this.account?.userId,
      ...(options.boardType === 'recommend' ? { recommend: '1' } : {}),
      ...(options.boardType === 'notice' ? { notice: '1' } : {}),
    });
    if (!Array.isArray(packet.gall_list)) throw new AppApiError('게시글 목록 응답 형식이 올바르지 않습니다.', 200);
    return packet.gall_list.map((entry: AppPacket): PostInfo => ({
      id: asString(entry.no),
      type: asString(entry.isNotice) === '1' ? 'notice' : entry.img_icon ? 'picture' : 'text',
      subject: asString(entry.headtext),
      title: asString(entry.subject),
      link: `https://m.dcinside.com/board/${encodeURIComponent(galleryId)}/${encodeURIComponent(asString(entry.no))}`,
      author: { nickname: asString(entry.name), userId: asString(entry.user_id), ip: asString(entry.ip) },
      date: asString(entry.date_time),
      count: asNumber(entry.hit),
      recommend: asNumber(entry.recommend),
      replyCount: asNumber(entry.total_comment),
    }));
  }

  private async readPacket(galleryId: string, postId: string): Promise<AppPacket> {
    const clientToken = await this.auth.clientToken();
    return this.get('/api/gall_view_new.php', { id: galleryId, no: postId, client_id: clientToken, confirm_id: this.account?.userId });
  }

  async getPost(options: { galleryId: string; postNo: string | number; extractImages?: boolean; includeImageSource?: boolean; includeRawHtml?: boolean }): Promise<AppPost | null> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const postNo = nonempty(options?.postNo, 'postNo');
    let packet: AppPacket;
    try { packet = await this.readPacket(galleryId, postNo); }
    catch (error) {
      if (error instanceof AppApiError && /삭제했거나 존재하지 않는 게시물|존재하지 않는 게시물/.test(error.message)) return null;
      throw error;
    }
    if (!packet.view_info || !packet.view_main) throw new AppApiError('게시글 본문 응답 형식이 올바르지 않습니다.', 200);
    const info = packet.view_info || {};
    const main = packet.view_main || {};
    const rawHtml = asString(main.memo);
    const { content, images } = parseMemo(rawHtml);
    return {
      postNo,
      title: asString(info.subject),
      author: asString(info.name),
      date: asString(info.date_time),
      content: options.includeImageSource && images.length ? `${content}\n${images.join('\n')}`.trim() : content,
      viewCount: asString(info.hit),
      recommendCount: asString(main.recommend),
      dislikeCount: asString(main.nonrecommend),
      commentCount: info.total_comment == null ? undefined : asNumber(info.total_comment),
      ...(options.includeRawHtml ? { rawHtml } : {}),
      ...(options.extractImages && images.length ? { images } : {}),
    };
  }

  async getComments(options: AppGetCommentsOptions): Promise<AppComments> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const postId = nonempty(options?.postId, 'postId');
    const startPage = options.page ?? 1;
    const delayMs = options.delayMs ?? 0;
    if (!Number.isInteger(startPage) || startPage < 1) throw new Error('page는 1 이상의 정수여야 합니다.');
    if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error('delayMs는 0 이상의 숫자여야 합니다.');

    let current = await this.commentPage(galleryId, postId, startPage, this.account?.userId);
    if (!options.allPages || !current.hasNextPage) return current;

    // 자동 조회가 중단돼도 마지막으로 받은 페이지에서 수동으로 이어갈 수 있다.
    const items = [...current.items];
    for (let count = 1; count < 100 && current.hasNextPage; count++) {
      if (delayMs > 0) await delay(delayMs);
      try {
        const next = await current.nextPage();
        if (!next || next.incomplete) break;
        items.push(...next.items);
        current = next;
      } catch {
        break;
      }
    }

    if (current.hasNextPage) return { ...current, items, incomplete: true };
    return { ...current, items };
  }

  private async commentPage(
    galleryId: string,
    postId: string,
    page: number,
    userId: string | undefined,
  ): Promise<AppComments> {
    // 페이지 사이에 로그인 상태가 바뀌면 다른 사용자로 조회한 댓글이 섞일 수 있다.
    if (userId !== this.account?.userId) throw new Error('계정이 변경됐습니다. 댓글을 다시 조회하세요.');

    const packet = await this.get('/api/comment_new.php', {
      style: 'new',
      id: galleryId,
      no: postId,
      re_page: page,
      user_id: userId,
    });
    const valid = Array.isArray(packet.comment_list);
    const list: AppPacket[] = valid ? packet.comment_list : [];
    const items = list.map(entry => ({
      parent: asString(entry.parent_no || entry.reple_id),
      id: asString(entry.comment_no),
      author: {
        nickname: asString(entry.name),
        userId: asString(entry.user_id),
        ip: asString(entry.ipData || entry.ip),
      },
      regDate: asString(entry.date_time),
      memo: asString(entry.comment_memo),
      isDeleted: entry.is_delete_flag,
    }));

    const hasNextPage = list.length > 0 && page < asNumber(packet.total_page);
    return {
      totalCount: asNumber(packet.total_comment),
      items,
      ...(!valid ? { incomplete: true } : {}),
      hasNextPage,
      nextPage: async () => {
        if (!hasNextPage) return null;
        return this.commentPage(galleryId, postId, page + 1, userId);
      },
    };
  }

  async createPost(options: AppCreatePostOptions): Promise<MobileCreatePostResult> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const subject = nonempty(options?.subject, 'subject');
    const content = nonempty(options?.content, 'content');
    const writer = this.writerFor(options.nickname, options.password);
    const appId = await this.waitForWrite();
    const fields: Record<string, string | number | undefined> = {
      id: galleryId,
      client_token: await this.auth.clientToken(),
      head_name: options.headText?.name,
      head_no: options.headText?.no,
      subject: appEncode(subject),
      user_id: writer.userId,
      name: writer.guest ? appEncode(writer.guest.nickname) : undefined,
      password: writer.guest?.password,
      code: options.captcha?.key,
      dcblock: options.captcha?.code,
      fix: '',
      secret_use: '0',
      is_quick: '0',
      use_gall_nickname: '0',
      not_allowed_pum: '0',
      write_movie: options.validateOnly ? undefined : '0',
      'memo_block[0]': encodeTextBlock(content),
      mode: options.validateOnly ? 'validate' : 'write',
    };

    let response: WriteResponse;
    try {
      response = await this.writePost(fields, appId);
    } catch (error) {
      return writeFailure(error);
    }

    const { packet, status } = response;
    if (!serverResult(packet)) {
      return { success: false, message: packetMessage(packet), responseStatus: status };
    }
    if (options.validateOnly) {
      return { success: true, responseStatus: status };
    }

    const postId = resultId(packet);
    const redirectUrl = postId
      ? `https://m.dcinside.com/board/${encodeURIComponent(galleryId)}/${postId}`
      : undefined;
    return { success: true, postId, responseStatus: status, redirectUrl };
  }

  async deletePost(options: AppDeletePostOptions): Promise<MobileDeletePostResult> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const postId = nonempty(options?.postId, 'postId');
    const accountUserId = options.password === undefined ? this.account?.userId : undefined;
    const password = accountUserId ? undefined : guestPassword(options.password ?? this.guest?.password);
    const appId = await this.auth.appId();
    const fields = {
      write_pw: password,
      user_id: accountUserId,
      client_token: await this.auth.clientToken(),
      id: galleryId,
      no: postId,
      mode: 'board_del2',
    };
    const { packet, status } = await this.post(`${APP_HOST}/api/gall_del.php`, fields, appId);
    const success = serverResult(packet);
    return {
      success,
      responseStatus: status,
      message: success ? undefined : packetMessage(packet),
    };
  }

  async createComment(options: AppCreateCommentOptions): Promise<MobileCreateCommentResult> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const postId = nonempty(options?.postId, 'postId');
    const content = nonempty(options?.content, 'content');
    const writer = this.writerFor(options.nickname, options.password);
    const appId = await this.waitForWrite();

    const fields = {
      id: galleryId,
      no: postId,
      board_id: '',
      best_chk: 'N',
      best_comno: '0',
      mode: 'com_write',
      user_id: writer.userId,
      comment_nick: writer.guest?.nickname,
      comment_pw: writer.guest?.password,
      client_token: await this.auth.clientToken(),
      use_gall_nickname: '0',
      use_bigdccon: '0',
      comment_memo: content,
      rand_code: options.captcha?.key,
      captcha_code: options.captcha?.code,
    };

    let response: WriteResponse;
    try {
      response = await this.post(`${APP_HOST}/api/comment_ok.php`, fields, appId);
    } catch (error) {
      return writeFailure(error);
    }

    const { packet, status } = response;
    if (!serverResult(packet)) {
      return { success: false, message: packetMessage(packet), responseStatus: status };
    }

    // 같은 닉네임과 내용의 기존 댓글을 잘못 지정하지 않도록 서버가 준 번호만 사용한다.
    return { success: true, commentId: resultId(packet), responseStatus: status };
  }

  async deleteComment(options: AppDeleteCommentOptions): Promise<MobileDeleteCommentResult> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const postId = nonempty(options?.postId, 'postId');
    const commentId = nonempty(options?.commentId, 'commentId');
    const accountUserId = options.password === undefined ? this.account?.userId : undefined;
    const password = accountUserId ? undefined : guestPassword(options.password ?? this.guest?.password);
    const appId = await this.auth.appId();
    const fields = {
      comment_pw: password,
      user_id: accountUserId,
      client_token: await this.auth.clientToken(),
      id: galleryId,
      no: postId,
      board_id: '',
      mode: 'comment_del',
      best_chk: 'N',
      best_comno: '0',
      comment_no: commentId,
    };
    const { packet, status } = await this.post(`${APP_HOST}/api/comment_del.php`, fields, appId);
    const success = serverResult(packet);
    return {
      success,
      responseStatus: status,
      message: success ? undefined : packetMessage(packet),
    };
  }
}
