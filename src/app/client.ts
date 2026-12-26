import * as cheerio from 'cheerio';
import type {
  AppApiClientOptions, AppCreateCommentOptions, AppCreatePostOptions,
  AppDeleteCommentOptions, AppDeletePostOptions, AppDeviceCredentials,
  Comments, MobileCreateCommentResult, MobileCreatePostResult,
  MobileDeleteCommentResult, MobileDeletePostResult, AppPost, PostInfo,
} from '../types';
import { AppAuth } from './auth';
import { AppApiError, AppPacket, appEncode, asNumber, asString, delay, failed, packetMessage, readPacket } from './wire';

const APP_HOST = 'https://app.dcinside.com';
const UPLOAD_HOST = 'https://upload.dcinside.com';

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

function decodeMemoMarkup(html: string): string {
  if (!/<\/?[a-z][\s>]/i.test(html) && /&lt;\/?(?:p|div|span|br|a|img|li|strong|b|i|em|u|ul|ol|blockquote|font)\b/i.test(html)) {
    return cheerio.load(`<main>${html}</main>`)('main').text();
  }
  return html;
}

function plainText(html: string): string {
  const withBreaks = decodeMemoMarkup(html).replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(?:p|div|li)>/gi, '\n');
  return cheerio.load(`<main>${withBreaks}</main>`)('main').text().replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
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

  constructor(options: AppApiClientOptions = {}) {
    this.fetcher = options.fetch || fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.settleMs = options.appIdSettleMs ?? 5500;
    if (this.settleMs < 0 || !Number.isFinite(this.settleMs)) throw new Error('appIdSettleMs는 0 이상의 숫자여야 합니다.');
    this.auth = new AppAuth(this.request.bind(this), options.credentials);
  }

  useAnonymous(nickname: string, password: string): this {
    this.guest = { nickname: nonempty(nickname, 'nickname'), password: guestPassword(password) };
    return this;
  }

  clearAnonymous(): this { this.guest = undefined; return this; }

  exportCredentials(): AppDeviceCredentials | null { return this.auth.exportCredentials(); }

  ensureAppId(): Promise<string> { return this.auth.appId(); }

  refreshAppId(): Promise<string> { return this.auth.refreshAppId(undefined, this.settleMs); }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers({ 'User-Agent': 'dcinside.app', Referer: 'http://www.dcinside.com/' });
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

  async getPostList(options: { galleryId: string; page: number; boardType?: 'all' | 'recommend' | 'notice' }): Promise<PostInfo[]> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const page = options?.page;
    if (!Number.isInteger(page) || page < 1) throw new Error('page는 1 이상의 정수여야 합니다.');
    const packet = await this.get('/api/gall_list_new.php', {
      id: galleryId, page,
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
    return this.get('/api/gall_view_new.php', { id: galleryId, no: postId, client_id: clientToken });
  }

  async getPost(options: { galleryId: string; postNo: string | number; extractImages?: boolean; includeImageSource?: boolean }): Promise<AppPost | null> {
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
    const memo = asString(main.memo);
    const $ = cheerio.load(decodeMemoMarkup(memo));
    const images = $('img[src]').map((_, element) => $(element).attr('src')).get().filter(Boolean) as string[];
    const content = plainText(memo);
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
      ...(options.extractImages && images.length ? { images } : {}),
    };
  }

  async getComments(options: { galleryId: string; postId: string | number; page?: number; allPages?: boolean }): Promise<Comments> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const postId = nonempty(options?.postId, 'postId');
    const startPage = options.page ?? 1;
    if (!Number.isInteger(startPage) || startPage < 1) throw new Error('page는 1 이상의 정수여야 합니다.');
    const items: Comments['items'] = [];
    let totalCount = 0;
    let incomplete = false;
    for (let page = startPage; page < startPage + 100; page++) {
      let packet: AppPacket;
      try { packet = await this.get('/api/comment_new.php', { style: 'new', id: galleryId, no: postId, re_page: page }); }
      catch (error) {
        if (page === startPage) throw error;
        incomplete = true;
        break;
      }
      totalCount = asNumber(packet.total_comment);
      if (!Array.isArray(packet.comment_list)) {
        incomplete = true;
        break;
      }
      const list = packet.comment_list;
      items.push(...list.map((entry: AppPacket) => ({
        parent: asString(entry.parent_no || entry.reple_id),
        id: asString(entry.comment_no),
        author: { nickname: asString(entry.name), userId: asString(entry.user_id), ip: asString(entry.ipData || entry.ip) },
        regDate: asString(entry.date_time),
        memo: asString(entry.comment_memo),
        isDeleted: entry.is_delete_flag,
      })));
      if (!options.allPages || page >= asNumber(packet.total_page) || !list.length) break;
      if (page === startPage + 99) incomplete = true;
    }
    return { totalCount, items, ...(incomplete ? { incomplete: true } : {}) };
  }

  async createPost(options: AppCreatePostOptions): Promise<MobileCreatePostResult> {
    const galleryId = nonempty(options?.galleryId, 'galleryId');
    const subject = nonempty(options?.subject, 'subject');
    const content = nonempty(options?.content, 'content');
    const guest = this.guestFor(options.nickname, options.password);
    const appId = await this.waitForWrite();
    const fields: Record<string, string | number | undefined> = {
      id: galleryId,
      client_token: await this.auth.clientToken(),
      head_name: options.headText?.name,
      head_no: options.headText?.no,
      subject: appEncode(subject),
      name: appEncode(guest.nickname),
      password: guest.password,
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
    const password = guestPassword(options.password ?? this.guest?.password);
    const appId = await this.auth.appId();
    const fields = {
      write_pw: password,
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
    const guest = this.guestFor(options.nickname, options.password);
    const appId = await this.waitForWrite();

    const fields = {
      id: galleryId,
      no: postId,
      board_id: '',
      best_chk: 'N',
      best_comno: '0',
      mode: 'com_write',
      comment_nick: guest.nickname,
      comment_pw: guest.password,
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
    const password = guestPassword(options.password ?? this.guest?.password);
    const appId = await this.auth.appId();
    const fields = {
      comment_pw: password,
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
