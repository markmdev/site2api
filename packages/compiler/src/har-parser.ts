import type { ClassifiedRequest, HarArchive, HarEntry, Json } from './types.js';
import { sensitive } from './redactor.js';

export const jsonMime = (value: string) => /^application\/(?:json|[\w!#$&^_.+-]+\+json)(?:\s*;|\s*$)/i.test(value.trim());
const header = (headers: HarEntry['request']['headers'], name: string) => headers?.find(h => h.name.toLowerCase() === name)?.value;
const decode = (text: string, encoding?: string) => encoding === 'base64' ? new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(text), v => v.charCodeAt(0))) : text;
export type Parsed = { entry: HarEntry; index: number; url: URL; body?: Json; response?: Json; missing: boolean; auth: boolean; invalidBody: boolean; diagnostic: ClassifiedRequest };

export function parseHar(archive: HarArchive): Parsed[] {
  if (archive?.log?.version !== '1.2' || !Array.isArray(archive.log.entries) || archive.log.entries.length > 10_000) throw new Error('INVALID_CAPTURE');
  const pages = new Map<string, number>();
  return archive.log.entries.map((entry, index) => {
    const url = new URL(entry.request.url);
    const method = entry.request.method.toUpperCase();
    const post = entry.request.postData;
    let body: Json | undefined;
    let invalidBody = false;
    if (post) {
      if (!jsonMime(post.mimeType ?? header(entry.request.headers, 'content-type') ?? '')) invalidBody = true;
      else try { body = JSON.parse(post.text ?? ''); }
      catch (error) { if (!(error instanceof SyntaxError)) throw error; invalidBody = true; }
    }
    const content = entry.response.content;
    const isJson = jsonMime(content.mimeType ?? header(entry.response.headers, 'content-type') ?? '');
    let response: Json | undefined;
    if (isJson && content.text?.trim() && (!content.encoding || content.encoding === 'base64')) {
      try { response = JSON.parse(decode(content.text, content.encoding)); }
      catch (error) {
        if (!(error instanceof SyntaxError || error instanceof TypeError || (error instanceof DOMException && error.name==='InvalidCharacterError'))) throw error;
        response = undefined;
      }
    }
    const tracking = /(?:^|[./_-])(analytics|telemetry|tracking|beacon|pixel|doubleclick|googletagmanager)(?:[./_-]|$)/i.test(url.hostname + url.pathname);
    const staticAsset = /^(?:text\/css|image\/|font\/|(?:application|text)\/(?:javascript|wasm))/.test(content.mimeType ?? '') || /\.(?:css|js|mjs|png|svg|jpg|woff2?)$/i.test(url.pathname);
    const missing = isJson && response === undefined;
    const status = entry.response.status;
    const classification = tracking ? 'telemetry_or_third_party' : staticAsset ? 'static_asset' : isJson ? 'candidate_json_api' : 'unsupported_non_json';
    const reason = tracking ? 'Recognized telemetry or tracking endpoint.' : staticAsset ? 'Static asset by MIME or file extension.' : !isJson ? 'Response did not declare a supported JSON MIME type.' : missing ? 'No usable embedded JSON; re-record the full browser context with response content included.' : status < 200 || status >= 300 ? 'JSON response did not succeed.' : 'Embedded JSON response; eligible for causal analysis.';
    const auth = Boolean(url.username || url.password || [...url.searchParams.keys()].some(sensitive) || [401,403,407].includes(status)
      || (entry.request.cookies?.length ?? 0) || (entry.response.cookies?.length ?? 0)
      || [...(entry.request.headers ?? []), ...(entry.response.headers ?? [])].some(h => sensitive(h.name) && h.value.trim()));
    if (entry.pageref !== undefined && !pages.has(entry.pageref)) pages.set(entry.pageref, pages.size);
    return { entry, index, url, body, response, missing, auth, invalidBody, diagnostic: { index, page: entry.pageref === undefined ? null : pages.get(entry.pageref)!, method: /^(GET|POST|OPTIONS|HEAD|PUT|PATCH|DELETE)$/.test(method) ? method : 'OTHER', classification, reason, included: false } };
  });
}
