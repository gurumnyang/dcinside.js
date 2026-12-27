import type { CookieJar } from 'tough-cookie';
import type { AxiosProxyConfig } from 'axios';

// Core public types for dcinside.js

export type ProxyConfig = false | AxiosProxyConfig;

export interface AuthorInfo {
  nickname: string;
  userId: string;
  ip: string;
}

export interface CommentItem {
  parent: string;
  id: string;
  author: AuthorInfo;
  regDate: string;
  memo: string;
  isDeleted?: string | number | boolean;
}

export interface Comments {
  totalCount: number;
  /** 추가 댓글 페이지를 일부 받지 못했을 때만 true */
  incomplete?: boolean;
  items: CommentItem[];
}

export interface Post {
  postNo: string;
  title: string;
  author: string;
  date: string;
  content: string;
  viewCount: string;
  recommendCount: string;
  dislikeCount: string;
  comments: Comments;
  images?: string[];
}

export interface PostInfo {
  id: string;
  type: 'notice' | 'picture' | 'text' | 'recommended' | 'unknown' | string;
  subject: string;
  title: string;
  link: string;
  author: AuthorInfo;
  date: string;
  count: number;
  recommend: number;
  replyCount: number;
}

export interface GetPostListOptions {
  page: number;
  galleryId: string;
  boardType?: 'all' | 'recommend' | 'notice';
  delayMs?: number;
  /**
   * Optional cookie jar for authenticated/remembered sessions.
   * When provided, list requests will include cookies stored in the jar.
   */
  jar?: CookieJar;
  proxy?: ProxyConfig;
}

export interface GetPostOptions {
  galleryId: string;
  postNo: string | number;
  extractImages?: boolean;
  includeImageSource?: boolean;
  retryCount?: number;
  proxy?: ProxyConfig;
}

export interface GetPostsOptions {
  galleryId: string;
  postNumbers: Array<string | number>;
  delayMs?: number;
  extractImages?: boolean;
  includeImageSource?: boolean;
  onProgress?: (current: number, total: number) => void;
  retryCount?: number;
  proxy?: ProxyConfig;
}

export interface ImageProcessOptions {
  mode?: 'replace' | 'extract' | 'both';
  placeholder?: string;
  includeSource?: boolean;
}

export interface AutocompleteGalleryItem {
  name: string;
  ko_name: string;
  gall_type: string;
  new_post?: string;
  total_post?: string;
  total_score?: string;
  member_count?: string;
  rank?: string;
  pr_profile?: string;
  state?: string;
  link?: string;
}

export interface AutocompleteWikiItem {
  title: string;
  gall_type: string;
}

export interface AutocompleteResponse {
  gallery?: Record<string, AutocompleteGalleryItem> & { total?: number | string };
  prgallery?: Record<string, AutocompleteGalleryItem> & { total?: number | string };
  recommend?: Record<string, AutocompleteGalleryItem> & { total?: number | string };
  wiki?: Record<string, AutocompleteWikiItem>;
  time?: { time: string };
}

export interface AutocompleteOptions {
  proxy?: ProxyConfig;
}

export interface SearchPost {
  title: string;
  content?: string;
  galleryName?: string;
  galleryId?: string;
  galleryType?: 'main' | 'mgallery' | 'mini' | 'person';
  date?: string;
  link: string;
}

export interface SearchGalleryItem {
  name?: string;
  id?: string;
  type?: 'board' | 'mgallery' | 'mini' | 'person';
  galleryType?: 'main' | 'mgallery' | 'mini' | 'person';
  link: string;
  rank?: number;
  new_post?: number;
  total_post?: number;
}

export interface SearchResult {
  query?: string;
  galleries: SearchGalleryItem[];
  posts: SearchPost[];
}

export interface SearchOptions {
  sort?: 'latest' | 'accuracy';
  proxy?: ProxyConfig;
}

export interface MobileLoginCookie {
  key: string;
  value: string;
  domain: string;
  path: string;
  httpOnly?: boolean;
  secure?: boolean;
  expires?: string;
}

export interface MobileLoginTokens {
  csrfToken: string;
  conKey: string;
  formToken?: string;
  returnUrl: string;
}

export interface MobileLoginOptions {
  code: string;
  password: string;
  keepLoggedIn?: boolean;
  returnUrl?: string;
  userAgent?: string;
  jar?: CookieJar;
  proxy?: ProxyConfig;
}

export interface MobileLoginResult {
  success: boolean;
  reason?: string;
  tokens: MobileLoginTokens;
  jar: CookieJar;
  cookies: MobileLoginCookie[];
  cookieHeader: string;
  redirectCount: number;
  finalUrl: string;
  finalStatus: number;
  finalHtml?: string;
  preflight?: Record<string, any>;
  loginPageHtml?: string;
}

export interface MobilePostImage {
  /** Raw image bytes to attach to the post. */
  data: Buffer;
  /** Filename presented to DCInside. */
  filename: string;
  /** MIME type such as image/jpeg or image/png. */
  contentType: string;
}

/** 앱 API의 기기 인증값. 안전한 저장소에 보관하고 로그에 출력하지 마세요. */
export interface AppDeviceCredentials {
  androidId?: string;
  securityToken?: string;
  fid?: string;
  refreshToken?: string;
  clientToken: string;
  appId?: string | null;
  appIdIssuedAt?: number | null;
}

/** 앱 본문 응답에는 댓글 수만 포함되며 목록은 getComments()로 조회한다. */
export type AppPost = Omit<Post, 'comments'> & {
  /** includeRawHtml이 true이면 서버가 보낸 view_main.memo 원문을 포함한다. */
  rawHtml?: string;
  commentCount?: number;
};

export interface AppGetCommentsOptions {
  galleryId: string;
  postId: string | number;
  page?: number;
  allPages?: boolean;
  /** allPages에서만 사용하는 페이지 간 대기 시간(ms). 기본값 0. */
  delayMs?: number;
}

export interface AppComments extends Comments {
  hasNextPage: boolean;
  /** 다음 한 페이지를 요청한다. 마지막 페이지에서는 요청 없이 null을 반환한다. */
  nextPage(): Promise<AppComments | null>;
}

export interface AppApiClientOptions {
  credentials?: AppDeviceCredentials;
  /** 테스트나 별도 네트워크 구성이 필요할 때 사용할 fetch 구현. */
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** 새 app_id 발급 뒤 글쓰기 호스트에 보내기 전 대기 시간. 기본 5500ms. */
  appIdSettleMs?: number;
}

export interface AppCaptchaAnswer {
  key: string;
  code: string;
}

/** 앱 계정 로그인. 비밀번호와 OTP는 클라이언트의 기기 인증 파일에 저장되지 않습니다. */
export interface AppLoginOptions {
  userId: string;
  password: string;
  otpCode?: string;
  captcha?: AppCaptchaAnswer;
}

export interface AppLoginResult {
  success: boolean;
  responseStatus: number;
  userId?: string;
  userNo?: string;
  otpRequired?: boolean;
  captchaRequired?: boolean;
  message?: string;
}

/** 앱 API의 본문은 일반 텍스트로 취급합니다. */
export interface AppCreatePostOptions {
  galleryId: string;
  subject: string;
  content: string;
  nickname?: string;
  password?: string;
  headText?: { no: number; name: string };
  captcha?: AppCaptchaAnswer;
  /** 실제 게시물을 만들지 않고 서버의 validate 모드만 호출합니다. */
  validateOnly?: boolean;
}

export interface AppDeletePostOptions {
  galleryId: string;
  postId: string | number;
  password?: string;
}

export interface AppCreateCommentOptions {
  galleryId: string;
  postId: string | number;
  content: string;
  nickname?: string;
  password?: string;
  captcha?: AppCaptchaAnswer;
}

export interface AppDeleteCommentOptions {
  galleryId: string;
  postId: string | number;
  commentId: string | number;
  password?: string;
}

/** 페이지에 걸린 Cloudflare Turnstile 보안 확인 정보 */
export interface TurnstileChallenge {
  type: 'turnstile';
  siteKey?: string;
  action?: string;
  /** 사용자가 브라우저에서 보안 확인을 완료해야 하는 페이지 */
  pageUrl: string;
}

export interface MobileCreatePostOptions {
  galleryId: string;
  subject: string;
  content: string;
  headText?: string | number;
  nickname?: string;
  password?: string;
  useGallNickname?: boolean;
  jar?: CookieJar;
  userAgent?: string;
  proxy?: ProxyConfig;
  extraFields?: Record<string, string | undefined>;
  /** Images attached in order through the mobile write form's upload[] field. */
  images?: MobilePostImage[];
  /** Add the DCInside logo and author nickname to attached images. Defaults to false. */
  signmark?: boolean;
  /** Turnstile token issued to the user by the write page in a real browser. */
  turnstileToken?: string;
}

export interface MobileCreatePostResult {
  success: boolean;
  postId?: string;
  redirectUrl?: string;
  message?: string;
  finalHtml?: string;
  responseStatus: number;
  /** CDN URLs inserted into the post body after image upload. */
  imageUrls?: string[];
  /** Set when the pre-submit check rejected the post on a page protected by Turnstile. */
  challenge?: TurnstileChallenge;
}

export interface MobileDeletePostOptions {
  galleryId: string;
  postId: string | number;
  jar?: CookieJar;
  password?: string;
  userAgent?: string;
  proxy?: ProxyConfig;
}

export interface MobileDeletePostResult {
  success: boolean;
  message?: string;
  finalHtml?: string;
  responseStatus: number;
}

export interface MobileCreateCommentOptions {
  galleryId: string;
  postId: string | number;
  content: string;
  jar?: CookieJar;
  nickname?: string;
  password?: string;
  captchaCode?: string;
  captchaKey?: string;
  /** Turnstile token issued to the user by the post page in a real browser. */
  turnstileToken?: string;
  useGallNickname?: boolean;
  userAgent?: string;
  proxy?: ProxyConfig;
}

export interface MobileCreateCommentResult {
  success: boolean;
  commentId?: string;
  message?: string;
  responseStatus: number;
  captchaKey?: string;
  captchaImageUrl?: string;
  /** Set when the comment was rejected on a page protected by Turnstile. */
  challenge?: TurnstileChallenge;
  finalHtml?: string;
  raw?: any;
}

export interface MobileDeleteCommentOptions {
  galleryId: string;
  postId: string | number;
  commentId: string | number;
  jar?: CookieJar;
  password?: string;
  userAgent?: string;
  proxy?: ProxyConfig;
}

export interface MobileDeleteCommentResult {
  success: boolean;
  message?: string;
  finalHtml?: string;
  responseStatus: number;
}

export interface BestRecommendOptions {
  galleryId: string;
  postId: string | number;
  jar?: CookieJar;
  userAgent?: string;
  proxy?: ProxyConfig;
}

export interface BestRecommendResult {
  success: boolean;
  message?: string;
  responseStatus: number;
  raw?: any;
}

export type ManagerGalleryType = 'minor' | 'mini' | 'person';

export interface ManagerBumpOptions {
  galleryId: string;
  postId: string | number;
  /** mobileLogin()으로 인증된 해당 갤러리 관리자 세션 */
  jar: CookieJar;
  /** 기본값은 마이너 갤러리(minor) */
  galleryType?: ManagerGalleryType;
  userAgent?: string;
  proxy?: ProxyConfig;
}

export interface ManagerBumpResult {
  success: boolean;
  message?: string;
  responseStatus: number;
  raw?: any;
}

export interface GalleryHeadText {
  id: string;
  name: string;
}

export interface GetGalleryHeadTextsOptions {
  galleryId: string;
  galleryType?: ManagerGalleryType;
  jar?: CookieJar;
  userAgent?: string;
  proxy?: ProxyConfig;
}

export interface ChangePostHeadTextOptions extends GetGalleryHeadTextsOptions {
  postId: string | number;
  headTextId: string | number;
  /** mobileLogin()으로 인증된 해당 갤러리 관리자 세션 */
  jar: CookieJar;
}

export interface ChangePostHeadTextResult {
  success: boolean;
  message?: string;
  responseStatus: number;
  headText: GalleryHeadText;
  raw?: any;
}
