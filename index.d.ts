import type { CookieJar } from 'tough-cookie';
import type { AxiosProxyConfig } from 'axios';

declare module "@gurumnyang/dcinside.js" {
  export type ProxyConfig = false | AxiosProxyConfig;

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
    fetch?: typeof fetch;
    timeoutMs?: number;
    appIdSettleMs?: number;
  }

  export interface AppCaptchaAnswer { key: string; code: string; }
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
  export interface AppCreatePostOptions {
    galleryId: string;
    subject: string;
    content: string;
    nickname?: string;
    password?: string;
    headText?: { no: number; name: string };
    captcha?: AppCaptchaAnswer;
    validateOnly?: boolean;
  }
  export interface AppDeletePostOptions { galleryId: string; postId: string | number; password?: string; }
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

  export class AppApiClient {
    constructor(options?: AppApiClientOptions);
    useAnonymous(nickname: string, password: string): this;
    clearAnonymous(): this;
    login(options: AppLoginOptions): Promise<AppLoginResult>;
    getAccount(): { userId: string; userNo?: string } | null;
    clearAccount(): this;
    exportCredentials(): AppDeviceCredentials | null;
    ensureAppId(): Promise<string>;
    refreshAppId(): Promise<string>;
    getPostList(options: { galleryId: string; page: number; boardType?: 'all' | 'recommend' | 'notice' }): Promise<PostInfo[]>;
    getPost(options: { galleryId: string; postNo: string | number; extractImages?: boolean; includeImageSource?: boolean; includeRawHtml?: boolean }): Promise<AppPost | null>;
    getComments(options: AppGetCommentsOptions): Promise<AppComments>;
    createPost(options: AppCreatePostOptions): Promise<MobileCreatePostResult>;
    deletePost(options: AppDeletePostOptions): Promise<MobileDeletePostResult>;
    createComment(options: AppCreateCommentOptions): Promise<MobileCreateCommentResult>;
    deleteComment(options: AppDeleteCommentOptions): Promise<MobileDeleteCommentResult>;
  }

  export function createAppClient(options?: AppApiClientOptions): AppApiClient;
  /**
   * 게시글 데이터 타입
   */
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
    /** 이미지 URL 배열 (extractImages 또는 'both' 모드 활성화 시 포함) */
    images?: string[];
  }

  /**
   * 댓글 데이터 타입
   */
  export interface Comments {
    totalCount: number;
    /** 추가 댓글 페이지를 일부 받지 못했을 때만 true */
    incomplete?: boolean;
    items: Array<{
      parent: string;
      id: string;
      author: {
        nickname: string;
        userId: string;
        ip: string;
      };
      regDate: string;
      memo: string;
    }>;
  }

  /**
   * 게시글 정보 객체 타입
   */
  export interface PostInfo {
    /** 게시글 번호 */
    id: string;
    /** 게시글 유형 ('notice', 'picture', 'text', 'recommended', 'unknown') */
    type: string;
    /** 말머리 */
    subject: string;
    /** 게시글 제목 */
    title: string;
    /** 게시글 링크 */
    link: string;
    /** 작성자 정보 */
    author: {
      /** 작성자 닉네임 */
      nickname: string;
      /** 작성자 ID */
      userId: string;
      /** 작성자 IP */
      ip: string;
    };
    /** 작성 날짜 */
    date: string;
    /** 조회수 */
    count: number;
    /** 추천수 */
    recommend: number;
    /** 댓글 수 */
    replyCount: number;
  }

  /**
   * getPostList 함수의 옵션 타입
   */
  export interface GetPostListOptions {
    page: number;
    galleryId: string;
    boardType?: 'all' | 'recommend' | 'notice';
    delayMs?: number;
    /** Optional cookie jar for authenticated/remembered sessions. */
    jar?: CookieJar;
    proxy?: ProxyConfig;
  }

  /**
   * getPost 함수의 옵션 타입
   */
  export interface GetPostOptions {
    galleryId: string;
    postNo: string | number;
    /** 이미지 URL을 추출하여 `images` 속성에 포함할지 여부 (기본값: false) */
    extractImages?: boolean;
    /** 본문 텍스트에 이미지 URL을 포함할지 여부 (기본값: false) */
    includeImageSource?: boolean;
    /** 이 게시글 요청에 사용할 재시도 횟수 (전역 기본값을 덮어씀) */
    retryCount?: number;
    proxy?: ProxyConfig;
  }

  /**
   * getPosts 함수의 옵션 타입
   */
  export interface GetPostsOptions {
    galleryId: string;
    postNumbers: Array<string | number>;
    delayMs?: number;
    /** 이미지 URL을 추출하여 `images` 속성에 포함할지 여부 (기본값: false) */
    extractImages?: boolean;
    /** 본문 텍스트에 이미지 URL을 포함할지 여부 (기본값: false) */
    includeImageSource?: boolean;
    onProgress?: (current: number, total: number) => void;
    retryCount?: number;
    proxy?: ProxyConfig;
  }

  /**
   * 이미지 처리 옵션 타입
   */
  export interface ImageProcessOptions {
    /** 처리 모드 ('replace', 'extract', 'both') */
    mode?: 'replace' | 'extract' | 'both';
    /** 이미지 대체 텍스트 */
    placeholder?: string;
    /** 이미지 URL 표시 여부 */
    includeSource?: boolean;
  }

  /** 페이지에 걸린 Cloudflare Turnstile 보안 확인 정보 */
  export interface TurnstileChallenge {
    type: 'turnstile';
    siteKey?: string;
    action?: string;
    pageUrl: string;
  }

  export interface MobilePostImage { data: Buffer; filename: string; contentType: string; }
  export interface MobileCreatePostResult {
    success: boolean;
    postId?: string;
    redirectUrl?: string;
    message?: string;
    finalHtml?: string;
    responseStatus: number;
    imageUrls?: string[];
    challenge?: TurnstileChallenge;
  }
  export interface MobileDeletePostResult { success: boolean; message?: string; finalHtml?: string; responseStatus: number; }
  export interface MobileDeleteCommentResult { success: boolean; message?: string; finalHtml?: string; responseStatus: number; }

  /** 모바일 댓글 작성 옵션 */
  export interface MobileCreateCommentOptions {
    galleryId: string;
    postId: string | number;
    content: string;
    jar?: CookieJar;
    nickname?: string;
    password?: string;
    captchaCode?: string;
    captchaKey?: string;
    /** 사용자가 브라우저에서 보안 확인을 마치고 받은 Turnstile 토큰 */
    turnstileToken?: string;
    useGallNickname?: boolean;
    userAgent?: string;
    proxy?: ProxyConfig;
  }

  /** 모바일 댓글 작성 결과 */
  export interface MobileCreateCommentResult {
    success: boolean;
    commentId?: string;
    message?: string;
    responseStatus: number;
    captchaKey?: string;
    captchaImageUrl?: string;
    challenge?: TurnstileChallenge;
    finalHtml?: string;
    raw?: any;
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
    jar: CookieJar;
  }

  export interface ChangePostHeadTextResult {
    success: boolean;
    message?: string;
    responseStatus: number;
    headText: GalleryHeadText;
    raw?: any;
  }

  /** 자동완성 결과 갤러리 항목 */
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

  /** 자동완성 위키 항목 */
  export interface AutocompleteWikiItem {
    title: string;
    gall_type: string;
  }

  /** 자동완성 응답 객체 */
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

  /**
   * 페이지 범위로 게시글 목록을 수집합니다.
   */
  export function getPostList(options: GetPostListOptions): Promise<PostInfo[]>;

  /**
   * (레거시 PC) 페이지 범위 게시글 목록 수집
   * @deprecated 모바일 기본 API(getPostList)를 사용하세요.
   */
  export function getPostListLegacy(options: GetPostListOptions): Promise<PostInfo[]>;

  /**
   * 게시글 번호로 게시글 내용을 가져옵니다.
   */
  export function getPost(options: GetPostOptions): Promise<Post | null>;

  /**
   * PC 버전(레거시) 게시글 내용을 가져옵니다.
   * @deprecated 모바일 버전 기본 API(getPost)를 사용하세요.
   */
  export function getPostLegacy(options: GetPostOptions): Promise<Post | null>;

  /**
   * 여러 게시글 번호로 게시글 내용을 가져옵니다.
   */
  export function getPosts(options: GetPostsOptions): Promise<Post[]>;

  /**
   * 검색어 자동완성 결과를 반환합니다.
   */
  export function getAutocomplete(query: string, options?: AutocompleteOptions): Promise<AutocompleteResponse>;

  /** 검색 결과 게시글 항목 */
  export interface SearchPost {
    title: string;
    content?: string;
    galleryName?: string;
    galleryId?: string;
    /** 갤러리 구분: main(메인), mgallery(마이너), mini(미니), person(인물) */
    galleryType?: 'main' | 'mgallery' | 'mini' | 'person';
    date?: string;
    link: string;
  }

  /** 검색 결과 갤러리 항목 */
  export interface SearchGalleryItem {
    name?: string;
    id?: string;
    /** 내부 타입(기존 호환): board(메인), mgallery, mini, person */
    type?: 'board' | 'mgallery' | 'mini' | 'person';
    /** 갤러리 구분: main(메인), mgallery(마이너), mini(미니), person(인물) */
    galleryType?: 'main' | 'mgallery' | 'mini' | 'person';
    link: string;
    rank?: number;
    new_post?: number;
    total_post?: number;
  }

  /** 검색 결과 객체 */
  export interface SearchResult {
    query?: string;
    galleries: SearchGalleryItem[];
    posts: SearchPost[];
  }

  export interface SearchOptions {
    sort?: 'latest' | 'accuracy';
    proxy?: ProxyConfig;
  }

  /**
   * 통합검색을 수행하고 파싱된 결과를 반환합니다.
   */
  /**
   * 통합검색을 수행하고 파싱된 결과를 반환합니다.
   * @param query 검색어
   * @param options 정렬 옵션
   */
  export function search(query: string, options?: SearchOptions): Promise<SearchResult>;

  /**
   * 지정된 시간(밀리초) 동안 실행을 지연시킵니다.
   */
  export function delay(ms: number): Promise<void>;

  /**
   * 무작위 User-Agent 문자열을 반환합니다.
   */
  export function getRandomUserAgent(): string;

  /**
   * 모바일 댓글 작성 엔드포인트를 호출합니다.
   */
  export function createComment(options: MobileCreateCommentOptions): Promise<MobileCreateCommentResult>;

  /**
   * 실시간 베스트 추천을 수행합니다.
   */
  export function recommendBest(options: BestRecommendOptions): Promise<BestRecommendResult>;

  /**
   * 해당 갤러리 관리자 세션으로 특정 게시글을 끌어올립니다.
   */
  export function bumpPost(options: ManagerBumpOptions): Promise<ManagerBumpResult>;

  /** 갤러리에서 선택 가능한 말머리 ID와 이름을 반환합니다. */
  export function getGalleryHeadTexts(options: GetGalleryHeadTextsOptions): Promise<GalleryHeadText[]>;

  /** 관리자 세션으로 특정 게시글의 말머리를 변경합니다. */
  export function changePostHeadText(options: ChangePostHeadTextOptions): Promise<ChangePostHeadTextResult>;
  
  /**
   * @deprecated getPostList를 사용하세요. PostInfo[]를 반환합니다.
   */
  export function getPostNumbers(options: GetPostListOptions): Promise<PostInfo[]>;

  /**
   * 크롤링 관련 에러 클래스
   */
  export class CrawlError extends Error {
    /** 에러 유형 ('network', 'parse', 'notFound', 'rate_limit', 'auth', 'unknown') */
    type: string;
    /** 원본 에러 객체 */
    originalError: Error | null;
    /** 추가 메타데이터 */
    metadata: Record<string, any>;
    /** 에러 발생 시간 */
    timestamp: Date;
    
    /**
     * 에러 로그를 콘솔에 출력합니다.
     * @param verbose 상세 정보 포함 여부
     */
    logError(verbose?: boolean): void;
    
    /**
     * 재시도 가능한 에러인지 확인합니다.
     */
    isRetryable(): boolean;
  }

  /**
   * 원본 스크레이퍼 함수들
   */
  export const raw: {
    scrapeBoardPage: (
      page: number, 
      galleryId: string, 
      options?: { 
        boardType?: string;
        id?: string | null;
        subject?: string | null;
        nickname?: string | null;
        ip?: string | null;
        jar?: CookieJar;
        proxy?: ProxyConfig;
      }
    ) => Promise<PostInfo[]>;
    /** 모바일 게시판 목록(기본) */
    scrapeBoardPage: (
      page: number,
      galleryId: string,
      options?: { boardType?: string; id?: string | null; subject?: string | null; nickname?: string | null; ip?: string | null; jar?: CookieJar; proxy?: ProxyConfig; }
    ) => Promise<PostInfo[]>;
    /** PC 게시판 목록(레거시) */
    scrapeBoardPageLegacy: (
      page: number,
      galleryId: string,
      options?: { boardType?: string; id?: string | null; subject?: string | null; nickname?: string | null; ip?: string | null; jar?: CookieJar; proxy?: ProxyConfig; }
    ) => Promise<PostInfo[]>;
    
    getPostContent: (
      galleryId: string, 
      no: string | number,
      options?: {
        extractImages?: boolean;
        includeImageSource?: boolean;
        retryCount?: number;
        proxy?: ProxyConfig;
      }
    ) => Promise<Post | null>;
    
    /** 모바일 게시글 파서(원본 접근) */
    getMobilePostContent: (
      galleryId: string,
      no: string | number,
      options?: {
        extractImages?: boolean;
        includeImageSource?: boolean;
        retryCount?: number;
        proxy?: ProxyConfig;
      }
    ) => Promise<Post | null>;
    
    getCommentsForPost: (
      no: string | number,
      galleryId: string,
      e_s_n_o: string,
      options?: {
        proxy?: ProxyConfig;
      }
    ) => Promise<Comments | null>;
    
    extractText: (
      $: any,
      selector: string,
      defaultValue?: string
    ) => string;
    
    replaceImagesWithPlaceholder: (
      element: any,
      placeholder?: string
    ) => void;
    
    processImages: (
      element: any,
      options?: ImageProcessOptions
    ) => string[] | null;

    getAutocomplete: (
      query: string,
      options?: AutocompleteOptions
    ) => Promise<AutocompleteResponse>;

    recommendBestPost: (
      options: BestRecommendOptions
    ) => Promise<BestRecommendResult>;

    bumpManagerPost: (
      options: ManagerBumpOptions
    ) => Promise<ManagerBumpResult>;

    getGalleryHeadTexts: (
      options: GetGalleryHeadTextsOptions
    ) => Promise<GalleryHeadText[]>;

    changePostHeadText: (
      options: ChangePostHeadTextOptions
    ) => Promise<ChangePostHeadTextResult>;
  };
}
