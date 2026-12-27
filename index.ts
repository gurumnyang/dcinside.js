// Public API (index.ts)
const scraper = require('./src/scraper');
const { delay, getRandomUserAgent } = require('./src/util');
const autocomplete = require('./src/autocomplete');
const searchModule = require('./src/search');
const auth = require('./src/auth');
import { AppApiClient } from './src/app/client';
import type {
  AutocompleteOptions,
  GetPostListOptions,
  PostInfo,
  GetPostOptions,
  Post,
  GetPostsOptions,
  MobileLoginOptions,
  MobileLoginResult,
  MobileCreatePostOptions,
  MobileCreatePostResult,
  MobileDeletePostOptions,
  MobileDeletePostResult,
  MobileCreateCommentOptions,
  MobileCreateCommentResult,
  MobileDeleteCommentOptions,
  MobileDeleteCommentResult,
  BestRecommendOptions,
  BestRecommendResult,
  ManagerBumpOptions,
  ManagerBumpResult,
  GetGalleryHeadTextsOptions,
  GalleryHeadText,
  ChangePostHeadTextOptions,
  ChangePostHeadTextResult,
  SearchOptions,
  AppApiClientOptions,
} from './src/types';

async function getPostList({ page, galleryId, boardType = 'all', jar, proxy }: GetPostListOptions): Promise<PostInfo[]> {
  return scraper.scrapeBoardPage(page, galleryId, { boardType, ...(jar ? { jar } : {}), ...(typeof proxy !== 'undefined' ? { proxy } : {}) });
}

// Legacy: PC board list
async function getPostListLegacy({ page, galleryId, boardType = 'all', jar, proxy }: GetPostListOptions): Promise<PostInfo[]> {
  return scraper.scrapeBoardPageLegacy(page, galleryId, { boardType, ...(jar ? { jar } : {}), ...(typeof proxy !== 'undefined' ? { proxy } : {}) });
}

// New default: use mobile post content
async function getPost({ galleryId, postNo, ...rest }: GetPostOptions): Promise<Post | null> {
  return scraper.getMobilePostContent(galleryId, postNo, rest);
}

// Legacy PC version retained for compatibility
async function getPostLegacy({ galleryId, postNo, ...rest }: GetPostOptions): Promise<Post | null> {
  return scraper.getPostContent(galleryId, postNo, rest);
}

async function getPosts({ galleryId, postNumbers, delayMs = 100, onProgress, ...rest }: GetPostsOptions): Promise<Post[]> {
  const out: Post[] = [];
  for (let i = 0; i < postNumbers.length; i++) {
    let no: any = postNumbers[i];
    if (typeof no !== 'string' && typeof no !== 'number') {
      if (no && typeof no === 'object' && (typeof no.id === 'string' || typeof no.id === 'number')) no = no.id;
      else { console.warn('Invalid post number entry, skip'); continue; }
    }
    try {
      const post = await scraper.getMobilePostContent(galleryId, no, rest);
      if (post) out.push(post);
    } catch (e: any) { console.error(`post ${no} error: ${e.message}`); }
    if (typeof onProgress === 'function') onProgress(i + 1, postNumbers.length);
    if (i < postNumbers.length - 1) await delay(delayMs);
  }
  return out;
}

async function getAutocomplete(query: string, options: AutocompleteOptions = {}) { return autocomplete.getAutocomplete(query, options); }
async function search(query: string, options: SearchOptions = {}) { return searchModule.search(query, options); }

async function mobileLogin(options: MobileLoginOptions): Promise<MobileLoginResult> {
  return auth.mobileLogin(options);
}

async function createPost(options: MobileCreatePostOptions): Promise<MobileCreatePostResult> {
  return scraper.createMobilePost(options);
}

async function deletePost(options: MobileDeletePostOptions): Promise<MobileDeletePostResult> {
  return scraper.deleteMobilePost(options);
}

async function createComment(options: MobileCreateCommentOptions): Promise<MobileCreateCommentResult> {
  return scraper.createMobileComment(options);
}

async function deleteComment(options: MobileDeleteCommentOptions): Promise<MobileDeleteCommentResult> {
  return scraper.deleteMobileComment(options);
}

async function recommendBest(options: BestRecommendOptions): Promise<BestRecommendResult> {
  const { galleryId, postId, ...rest } = options;
  return scraper.recommendBestPost({ galleryId, postId, ...rest });
}

async function bumpPost(options: ManagerBumpOptions): Promise<ManagerBumpResult> {
  return scraper.bumpManagerPost(options);
}

async function getGalleryHeadTexts(options: GetGalleryHeadTextsOptions): Promise<GalleryHeadText[]> {
  return scraper.getGalleryHeadTexts(options);
}

async function changePostHeadText(options: ChangePostHeadTextOptions): Promise<ChangePostHeadTextResult> {
  return scraper.changePostHeadText(options);
}

function createAppClient(options: AppApiClientOptions = {}): AppApiClient {
  return new AppApiClient(options);
}

export = {
  getPostList,
  getPost,
  getPostListLegacy,
  getPostLegacy,
  getPosts,
  getAutocomplete,
  search,
  mobileLogin,
  createPost,
  createComment,
  deletePost,
  deleteComment,
  recommendBest,
  bumpPost,
  getGalleryHeadTexts,
  changePostHeadText,
  createAppClient,
  getPostNumbers: getPostList,
  delay,
  getRandomUserAgent,
  // Node는 ESM 이름 가져오기를 분석할 때 여기서 멈춘다. 새 export는 이 줄보다 위에 추가한다.
  AppApiClient,
  raw: { ...scraper, ...autocomplete, ...searchModule, ...auth },
};
