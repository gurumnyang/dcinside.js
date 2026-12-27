import * as cheerio from 'cheerio';
import config = require('../../config');
import { getWithRetry, postWithRetry } from '../../http';
import { delay } from '../../util';
import type { CommentItem, ProxyConfig } from '../../types';
const { removeNonContentElements } = require('./html');

const MOBILE_BASE_URL = 'https://m.dcinside.com';

function normalizeText(t: string): string {
  return (t || '').replace(/\s+/g, ' ').trim();
}

function extractTextPreserveNewlines($: any, $container: cheerio.Cheerio): string {
  if (!$container || !$container.length) return '';
  $container.find('br').replaceWith('\n');
  $container.find('p, div, li, h1, h2, h3, h4, h5, h6').each((_, el) => $(el).after('\n'));
  const raw = $container.text().replace(/\r/g, '');
  return raw.replace(/\n{3,}/g, '\n\n').trim();
}

function extractNumber(text: string, fallback: string = '0'): string {
  const m = (text || '').toString().match(/([\d,]+)/);
  return m ? m[1].replace(/,/g, '') : fallback;
}

function processImagesMobile($container: cheerio.Cheerio, options: { mode?: 'replace'|'extract'|'both', placeholder?: string, includeSource?: boolean } = {}) {
  const { mode = 'replace', placeholder = 'image', includeSource = false } = options;
  const imageUrls: string[] = [];

  $container.find('img').each((i, img) => {
    const attribs = (img as any).attribs || {};
    const dataOriginal = attribs['data-original'] || '';
    const dataSrc = attribs['data-src'] || '';
    const src = attribs['src'] || '';
    let imageUrl = (dataOriginal || dataSrc || src) as string;
    if (!imageUrl) return;
    if (!/^https?:\/\//i.test(imageUrl)) {
      const leadingSlash = imageUrl.startsWith('/') ? '' : '/';
      imageUrl = `${MOBILE_BASE_URL}${leadingSlash}${imageUrl}`;
    }
    imageUrls.push(imageUrl);
  });

  if (mode === 'replace' || mode === 'both') {
    $container.find('img').each((i, img) => {
      const replacement = includeSource && imageUrls[i]
        ? `[${placeholder}(${i}):"${imageUrls[i]}"]\n`
        : `[${placeholder}(${i})]\n`;
      (img as any).tagName = 'span';
      (img as any).attribs = {};
      (img as any).children = [{ data: replacement, type: 'text' }];
    });
  }

  return (mode === 'extract' || mode === 'both') ? imageUrls : null;
}

type CommentRow = Omit<CommentItem, 'parent'> & { isReply: boolean };

function parseCommentRows($: ReturnType<typeof cheerio.load>): CommentRow[] {
  const items: CommentRow[] = [];
  const pageIds = new Set<string>();

  $('.all-comment-lst > li').each((_, li) => {
    const $li = $(li);
    const id = String($li.attr('no') || '').trim();
    if (id && pageIds.has(id)) return;
    if (id) pageIds.add(id);
    const nicknameEl = $li.find('a.nick, button.nick').first();
    const nameRaw = normalizeText(nicknameEl.text()).replace(/^글쓴\s*/, '');
    const userId = $li.find('.blockCommentId').first().attr('data-info') || '';
    const ip = ($li.find('.ip').first().text() || '').replace(/[()]/g, '').trim();
    const regDate = normalizeText($li.find('span.date').first().text());
    const memoEl = $li.find('p.txt').first();
    memoEl.find('br').replaceWith('\n');
    const memo = memoEl.text().replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!id && !nameRaw && !memo) return;
    const klass = $li.attr('class') || '';
    const isReply = /\bcomment-add\b/.test(klass);
    items.push({
      isReply,
      id,
      author: { userId, nickname: nameRaw, ip },
      regDate,
      memo,
    });
  });
  return items;
}

/** 페이지 경계에서 겹친 댓글을 제거하고 등록순으로 정렬한 뒤에 답글의 부모를 결정한다. */
function linkReplies(rows: CommentRow[]): CommentItem[] {
  let parentId = '0';
  return rows.map(({ isReply, ...item }) => {
    if (!isReply && item.id) parentId = item.id;
    return { ...item, parent: isReply ? parentId : '0' };
  });
}

/**
 * 게시글 HTML에는 최신 댓글 한 페이지만 들어 있으므로 나머지 페이지를 이어서 받습니다.
 * 서버는 최신 페이지를 1페이지로 주기 때문에 역순으로 합쳐 등록순을 유지합니다.
 */
async function fetchAllComments(
  firstHtml: string,
  totalCount: number,
  url: string,
  options: { retryCount?: number; proxy?: ProxyConfig; headers: Record<string, string>; galleryId: string; postNo: string },
): Promise<{ items: CommentItem[]; incomplete: boolean }> {
  const { COMMENT_PAGE_SIZE, MAX_COMMENT_PAGES, DELAY_BETWEEN_REQUESTS } = config.CRAWL;
  const { retryCount, proxy, headers, galleryId, postNo } = options;
  const $first = cheerio.load(firstHtml);
  const pages = [parseCommentRows($first)];
  const seenIds = new Set(pages[0].map(row => row.id).filter(Boolean));
  let overlap = 0;
  let pageCount = Math.ceil(totalCount / COMMENT_PAGE_SIZE);

  try {
    for (let page = 2; page <= pageCount && page <= MAX_COMMENT_PAGES; page++) {
      await delay(DELAY_BETWEEN_REQUESTS);
      const payload = new URLSearchParams({
        id: $first('#id').attr('value') || galleryId,
        no: $first('#no').attr('value') || postNo,
        cpage: String(page),
        managerskill: '',
        csort: '',
        permission_pw: '',
      });
      const html = await postWithRetry(`${MOBILE_BASE_URL}/ajax/response-comment`, payload.toString(), {
        responseType: 'text',
        headers: {
          ...headers,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          'Referer': url,
        },
        retryCount,
        ...(typeof proxy !== 'undefined' ? { proxy } : {}),
      } as any);
      const rows = parseCommentRows(cheerio.load(html));
      const fresh = rows.filter(row => !row.id || !seenIds.has(row.id));
      // 빈 페이지나 같은 페이지만 반복해서 받으면 중단하고 incomplete로 알린다.
      if (!fresh.length) break;
      for (const row of fresh) {
        if (row.id) seenIds.add(row.id);
      }
      pages.push(fresh);

      // 삭제된 댓글도 총수에 포함되므로 페이지 사이에서 실제로 겹친 번호만큼만 더 읽는다.
      overlap += rows.length - fresh.length;
      pageCount = Math.ceil((totalCount + overlap) / COMMENT_PAGE_SIZE);
    }
  } catch (e: any) {
    // 본문과 이미 받은 댓글은 살리고, 누락은 incomplete로 알린다.
    // eslint-disable-next-line no-console
    console.error(`모바일 게시글 ${postNo} 댓글 일부 수집 실패 (${pages.length}/${pageCount}페이지): ${e.message}`);
  }

  return { items: linkReplies(pages.reverse().flat()), incomplete: pages.length < pageCount };
}

function parseMobilePostHtml(html: string, options: { extractImages?: boolean, includeImageSource?: boolean } = {}) {
  const { extractImages = true, includeImageSource = false } = options;
  const $ = cheerio.load(html);

  let title = normalizeText($('span.tit').first().text());
  if (!title) {
    const ogt = $('meta[property="og:title"]').attr('content') || '';
    title = normalizeText(ogt.split(' - ')[0] || ogt);
  }
  title = title.replace(/^\[[^\]]+\]\s*/, '').trim();

  const headerInfo = $('ul.ginfo2').first().find('li');
  const author = normalizeText(headerInfo.eq(0).text());
  const date = normalizeText(headerInfo.eq(1).text());

  const contentEl = $('.thum-txtin');
  removeNonContentElements(contentEl);
  const imgOpts = { mode: extractImages ? 'both' as const : 'replace' as const, placeholder: 'image', includeSource: includeImageSource };
  const imageUrls = processImagesMobile(contentEl, imgOpts) || undefined;
  const content = extractTextPreserveNewlines($, contentEl);

  let viewCount = '0';
  let recommendCount = '0';
  let dislikeCount = '0';

  $('ul.ginfo2 li').each((_, li) => {
    const t = $(li).text();
    if (/^\s*조회(수)?/i.test(t)) viewCount = extractNumber(t, '0');
    if (/^\s*추천/i.test(t)) recommendCount = extractNumber(t, recommendCount);
  });
  const recommBtn = $('#recomm_btn').text();
  if (recommBtn) recommendCount = extractNumber(recommBtn, recommendCount);
  const nonRecommBtn = $('#nonrecomm_btn').text();
  if (nonRecommBtn) dislikeCount = extractNumber(nonRecommBtn, dislikeCount);

  let totalCount = 0;
  const totalHidden = $('#reple_totalCnt').attr('value');
  if (totalHidden) totalCount = parseInt(totalHidden, 10) || 0;
  const items = linkReplies(parseCommentRows($));
  if (!totalCount) totalCount = items.length;

  return { title, author, date, content, viewCount, recommendCount, dislikeCount, comments: { totalCount, items }, images: (extractImages && imageUrls && imageUrls.length) ? imageUrls : undefined };
}

async function getMobilePostContent(galleryId: string = 'chatgpt', no: string | number, options: { extractImages?: boolean, includeImageSource?: boolean, retryCount?: number, proxy?: ProxyConfig } = {}) {
  const { extractImages = true, includeImageSource = false, retryCount, proxy } = options;
  if (no === undefined || no === null) return null;
  const postNo = String(no);
  if (!postNo) return null;

  const url = `${MOBILE_BASE_URL}/board/${encodeURIComponent(galleryId)}/${encodeURIComponent(postNo)}`;
  try {
    const MOBILE_HEADERS = {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1 Mobile/15E148 Safari/604.1',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
      'Referer': 'https://m.dcinside.com/',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
    };
    const html = await getWithRetry(url, {
      responseType: 'text',
      headers: MOBILE_HEADERS,
      retryCount,
      ...(typeof proxy !== 'undefined' ? { proxy } : {}),
    } as any);
    const parsed = parseMobilePostHtml(html, { extractImages, includeImageSource });
    if (!parsed) return null;
    if (parsed.comments.totalCount > config.CRAWL.COMMENT_PAGE_SIZE) {
      const { items, incomplete } = await fetchAllComments(html, parsed.comments.totalCount, url, {
        retryCount, proxy, headers: MOBILE_HEADERS, galleryId, postNo,
      });
      parsed.comments = { ...parsed.comments, items, ...(incomplete ? { incomplete } : {}) };
    }
    return { postNo, ...parsed };
  } catch (e: any) {
    // eslint-disable-next-line no-console
    console.error(`모바일 게시글 ${no} 수집 오류: ${e.message} (URL: ${url})`);
    return null;
  }
}

export = { getMobilePostContent, parseMobilePostHtml };
