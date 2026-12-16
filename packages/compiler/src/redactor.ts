export const sensitive = (name: string) => /(?:^|[-_])(cookie|authorization|auth|session|csrf|xsrf|token|key|secret|password|credential)(?:$|[-_])|^(?:setcookie|apikey|accesstoken|refreshtoken|sessionid|xcsrftoken)$/i.test(name);
export const privateField = (name: string) => /executive|e[-_]?mail|phone|password|address|birth|social.security|(?:first|last|full)[_-]?name/i.test(name) || sensitive(name);
export const identifier = (value: string) => /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value) && !['__proto__', 'prototype', 'constructor'].includes(value);
export const safePath = (path: unknown): boolean => Array.isArray(path) && path.length <= 36 && path.every(k => typeof k === 'number' ? Number.isSafeInteger(k) && k >= 0 : typeof k === 'string' && k.length <= 100 && /^[\w ./:@-]+$/.test(k) && !privateField(k) && !['__proto__', 'prototype', 'constructor'].includes(k));

export function credentialFragments(value: string): string[] {
  return [value,...value.split(/[;\s]+/).flatMap(part=>[part,...part.split(/=(.*)/s).slice(1,2)])].map(s=>s.trim()).filter(s=>s.length>=8 && s.length<=512);
}
