import DOMPurify from 'dompurify';
import { activeSession, callLuaCallback, bindMethod, luaToJs, resolveColorHex, emitGuiSync, registerCallbackScope, pushDevConsoleLog } from './GameApiBridge';
import { resolveBricklaAsset } from '../services/assetService';
import { assertScope } from './scopePolicy';

export interface GuiScriptParsed {
  html: string;
  luaCode: string;
}

const bindGuiMethod = (owner: any, fn: (...args: any[]) => any) => bindMethod(owner, fn);

/**
 * Parses a GuiScript source code, extracting the embedded @HTML.func block
 */
export function parseGuiScriptSource(source: string): GuiScriptParsed {
  if (!source || typeof source !== 'string') {
    return { html: '', luaCode: '' };
  }

  const htmlMarkerRegex = /@HTML(?:\.func)?/i;
  const match = source.match(htmlMarkerRegex);

  if (!match) {
    return { html: '', luaCode: source };
  }

  const markerIdx = match.index!;
  const markerLength = match[0].length;

  const beforeMarker = source.slice(0, markerIdx);
  const afterMarker = source.slice(markerIdx + markerLength);

  const lines = afterMarker.split('\n');
  const htmlLines: string[] = [];
  const luaLines: string[] = [];

  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

  let readingHtml = true;
  let tagDepth = 0;
  let inComment = false;
  let inStyle = false;
  let inScriptTag = false;
  let inOpenTag: { tagName: string; closing: boolean } | null = null;
  let quoteChar: string | null = null;

  const isLuaStartLine = (trimmed: string) => {
    if (!trimmed) return false;
    if (/^(Gui|World|world|Player|Players|InitialItems|Input|Network|Debug|Tween|Teams|Sound|Lighting|Camera|Debris|JSON|Instance|Sky|Mouse|Modules|Selection|entity|tool|Tool|script|Script)\s*[:.]/.test(trimmed)) {
      return true;
    }
    if (/^(delay|spawn|wait|setTimeout|setInterval|print|warn|vec3|color|pcall|xpcall|require|pairs|ipairs|assert|error)\s*\(/.test(trimmed)) {
      return true;
    }
    if (/^(math|string|table|os|coroutine|_G)\s*\./.test(trimmed)) {
      return true;
    }
    if (/^(local|function|if|for|while|repeat|return|do)\b/.test(trimmed) || trimmed.startsWith('--')) {
      return true;
    }
    if (/^\(\s*(function\b|[a-zA-Z_])/.test(trimmed)) {
      return true;
    }
    if (/^[a-zA-Z_][a-zA-Z0-9_.]*\s*:\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\(/.test(trimmed)) {
      return true;
    }
    if (/^[a-zA-Z_][a-zA-Z0-9_.]*\s*\(/.test(trimmed)) {
      return true;
    }
    if (/^[a-zA-Z_][a-zA-Z0-9_.]*\s*=\s*[^=]/.test(trimmed) && !trimmed.includes('</')) {
      return true;
    }
    return false;
  };

  const scanHtmlLine = (line: string) => {
    let i = 0;
    const n = line.length;
    while (i < n) {
      if (inComment) {
        const endIdx = line.indexOf('-->', i);
        if (endIdx === -1) return;
        inComment = false;
        i = endIdx + 3;
        continue;
      }

      if (inStyle) {
        const closeMatch = line.slice(i).match(/<\/style\s*>/i);
        if (!closeMatch || closeMatch.index === undefined) return;
        inStyle = false;
        i += closeMatch.index + closeMatch[0].length;
        continue;
      }

      if (inScriptTag) {
        const closeMatch = line.slice(i).match(/<\/script\s*>/i);
        if (!closeMatch || closeMatch.index === undefined) return;
        inScriptTag = false;
        i += closeMatch.index + closeMatch[0].length;
        continue;
      }

      if (inOpenTag) {
        const ch = line[i];
        if (quoteChar) {
          if (ch === quoteChar && line[i - 1] !== '\\') {
            quoteChar = null;
          }
          i++;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quoteChar = ch;
          i++;
          continue;
        }
        if (ch === '>') {
          const prevChar = i > 0 ? line[i - 1] : '';
          const selfClosing = prevChar === '/';
          const tag = inOpenTag.tagName;
          const isClosing = inOpenTag.closing;
          inOpenTag = null;
          if (isClosing) {
            tagDepth = Math.max(0, tagDepth - 1);
          } else if (tag === 'style' && !selfClosing) {
            inStyle = true;
          } else if (tag === 'script' && !selfClosing) {
            inScriptTag = true;
          } else if (!selfClosing && !VOID_TAGS.has(tag)) {
            tagDepth += 1;
          }
          i++;
          continue;
        }
        i++;
        continue;
      }

      if (line.startsWith('<!--', i)) {
        inComment = true;
        i += 4;
        continue;
      }

      if (line[i] === '<') {
        const closeTagMatch = line.slice(i).match(/^<\/([a-zA-Z][a-zA-Z0-9:-]*)/);
        if (closeTagMatch) {
          inOpenTag = { tagName: closeTagMatch[1].toLowerCase(), closing: true };
          i += closeTagMatch[0].length;
          continue;
        }
        const openTagMatch = line.slice(i).match(/^<([a-zA-Z][a-zA-Z0-9:-]*)/);
        if (openTagMatch) {
          inOpenTag = { tagName: openTagMatch[1].toLowerCase(), closing: false };
          i += openTagMatch[0].length;
          continue;
        }
      }

      i++;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (readingHtml) {
      const inHtmlConstruct = inComment || inStyle || inScriptTag || Boolean(inOpenTag);
      const isExplicitEnd =
        trimmed.startsWith('@HTML.end') ||
        trimmed.startsWith('@END') ||
        trimmed.startsWith('@LUA') ||
        trimmed.startsWith('-- Lua') ||
        trimmed.startsWith('-- LUA') ||
        trimmed.startsWith('--Lua');

      if (isExplicitEnd && tagDepth <= 0 && !inHtmlConstruct) {
        readingHtml = false;
        if (!trimmed.startsWith('@')) {
          luaLines.push(line);
        }
        continue;
      }

      if (tagDepth <= 0 && !inHtmlConstruct && isLuaStartLine(trimmed) && !trimmed.startsWith('<')) {
        readingHtml = false;
        luaLines.push(line);
        continue;
      }

      scanHtmlLine(line);
      htmlLines.push(line);

      if (tagDepth === 0 && !inComment && !inStyle && !inScriptTag && !inOpenTag && i + 1 < lines.length) {
        const nextTrimmed = lines[i + 1].trim();
        const nextIsLua = isLuaStartLine(nextTrimmed) && !nextTrimmed.startsWith('<');

        if (nextIsLua) {
          readingHtml = false;
        }
      }
    } else {
      if (trimmed.startsWith('@HTML.end') || trimmed.startsWith('@END') || trimmed.startsWith('@LUA')) {
        continue;
      }
      luaLines.push(line);
    }
  }

  const html = htmlLines.join('\n').trim();
  const luaCode = (beforeMarker.trim() + '\n' + luaLines.join('\n')).trim();

  return { html, luaCode };
}


const RESERVED_DOM_IDS = new Set([
  'root',
  'root2',
  'guiOverlayContainer',
  'brickla_gui_notifications',
  'brickla_gui_hint',
  'brickla_gui_announce',
  'brickla_gui_prompt',
  'brickla_gui_confirm'
]);

const isSafeAssetUrl = (rawUrl: string): boolean => {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  if (s.startsWith('/') || s.startsWith('./') || s.startsWith('../')) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|bmp|ico);/i.test(s)) return true;
  if (/^(https?:|blob:)/i.test(s)) return true;
  return false;
};

const hasDangerousCssValue = (val: string): boolean => {
  const s = String(val || '');
  if (/expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:|-moz-binding/i.test(s)) return true;
  if (/data\s*:\s*(?:text\/html|image\/svg\+xml)/i.test(s)) return true;
  return false;
};

/** Scopes arbitrary CSS rules inside a Lua @HTML <style> block to #guiOverlayContainer. */
const scopeCssToOverlay = (rawCss: string): string => {
  if (!rawCss) return '';
  let css = rawCss
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/url\s*\(\s*(['"]?)\s*(javascript:|vbscript:|data:text\/html)[^)]*\)/gi, 'none');

  const prefixSelector = (sel: string): string => {
    const s = sel.trim();
    if (!s) return s;
    if (/^(from|to|\d+%)$/i.test(s)) return s;
    if (/^(#guiOverlayContainer\b)/i.test(s)) return s;
    if (/^(html|body|:root)(\s|>|$|:)/i.test(s)) {
      return s.replace(/^(html|body|:root)/i, '#guiOverlayContainer');
    }
    return `#guiOverlayContainer ${s}`;
  };

  const scopeBlock = (input: string): string => {
    let out = '';
    let i = 0;
    const n = input.length;
    while (i < n) {
      // Preserve whitespace & comments
      if (input.startsWith('/*', i)) {
        const end = input.indexOf('*/', i + 2);
        if (end === -1) break;
        out += input.slice(i, end + 2);
        i = end + 2;
        continue;
      }
      const braceIdx = input.indexOf('{', i);
      if (braceIdx === -1) {
        out += input.slice(i);
        break;
      }
      const header = input.slice(i, braceIdx);
      const trimmedHeader = header.trim();
      // Find matching closing brace
      let depth = 1;
      let j = braceIdx + 1;
      let inStr: string | null = null;
      while (j < n && depth > 0) {
        const ch = input[j];
        if (inStr) {
          if (ch === inStr && input[j - 1] !== '\\') inStr = null;
        } else if (ch === '"' || ch === "'") {
          inStr = ch;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
        }
        j++;
      }
      const body = input.slice(braceIdx + 1, Math.max(braceIdx + 1, j - 1));
      if (trimmedHeader.startsWith('@')) {
        const lower = trimmedHeader.toLowerCase();
        if (lower.startsWith('@keyframes') || lower.startsWith('@-webkit-keyframes') || lower.startsWith('@font-face')) {
          out += `${trimmedHeader} {${body}}`;
        } else {
          out += `${trimmedHeader} {${scopeBlock(body)}}`;
        }
      } else {
        const scopedSel = trimmedHeader
          .split(',')
          .map(prefixSelector)
          .filter(Boolean)
          .join(', ');
        const safeBody = body.replace(/position\s*:\s*fixed/gi, 'position: absolute');
        out += `${scopedSel} {${safeBody}}`;
      }
      i = j;
    }
    return out;
  };

  return scopeBlock(css);
};

const findGuiElement = (id: any): HTMLElement | null => {
  const cleanId = String(id || '').replace(/^#/, '').trim();
  if (!cleanId || RESERVED_DOM_IDS.has(cleanId) || typeof document === 'undefined') return null;
  const container = getGuiOverlayContainer();
  if (!container) return null;
  try {
    return container.querySelector(`#${CSS.escape(cleanId)}`) as HTMLElement | null;
  } catch {
    return null;
  }
};

const resolveSafeNewGuiId = (rawId: string): string | null => {
  const cleanId = String(rawId || '').replace(/^#/, '').trim();
  if (!cleanId || RESERVED_DOM_IDS.has(cleanId)) return null;
  if (typeof document !== 'undefined') {
    const existingGlobal = document.getElementById(cleanId);
    const container = getGuiOverlayContainer();
    if (existingGlobal && (!container || !container.contains(existingGlobal))) {
      return `gui_u_${cleanId}`;
    }
  }
  return cleanId;
};

const isGuiRuntimeActive = (expectedGen?: number): boolean => {
  if (activeSession.isRuntimeActive === false) return false;
  if (expectedGen !== undefined && (activeSession.sessionGeneration ?? 0) !== expectedGen) return false;
  return true;
};

const scheduleGuiRetry = (fn: () => void, delayMs: number) => {
  if (!isGuiRuntimeActive()) return null;
  const gen = activeSession.sessionGeneration ?? 0;
  const timer = setTimeout(() => {
    if (!isGuiRuntimeActive(gen)) return;
    fn();
  }, delayMs);
  activeSession.activeTimers.push(timer);
  return timer;
};

/**
 * Sanitizes HTML to prevent dangerous XSS/iframe escapes while preserving valid UI elements & inline styling
 */
export function sanitizeGuiHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  const cleaned = DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['style'],
    ADD_ATTR: ['style'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link', 'svg'],
    FORBID_ATTR: ['srcdoc', 'formaction'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|blob):|data:image\/(?:png|jpeg|jpg|gif|webp|bmp|ico);|\/|\.\.?\/|#)/i
  });
  if (typeof document === 'undefined') return cleaned;
  const tpl = document.createElement('div');
  tpl.innerHTML = cleaned;
  tpl.querySelectorAll('style').forEach(styleEl => {
    styleEl.textContent = scopeCssToOverlay(styleEl.textContent || '');
  });
  tpl.querySelectorAll('img').forEach(img => {
    const src = img.getAttribute('src') || '';
    if (src && !isSafeAssetUrl(src)) {
      img.removeAttribute('src');
    }
  });
  tpl.querySelectorAll('*').forEach(node => {
    const el = node as HTMLElement;
    if (el.id) {
      const safeId = resolveSafeNewGuiId(el.id);
      if (!safeId) el.removeAttribute('id');
      else if (safeId !== el.id) el.id = safeId;
    }
    const rawStyle = el.getAttribute('style') || '';
    if (rawStyle && hasDangerousCssValue(rawStyle)) {
      el.removeAttribute('style');
    }
    if (el.style) {
      if (el.style.position === 'fixed') el.style.position = 'absolute';
      const zNum = Number(el.style.zIndex);
      if (isFinite(zNum) && zNum > 999) el.style.zIndex = '999';
    }
  });
  return tpl.innerHTML;
}

export function mountHtmlSnippet(rawHtml: string, mountKey?: string): void {
  if (!rawHtml || typeof document === 'undefined' || !isGuiRuntimeActive()) return;
  const container = getGuiOverlayContainer();
  if (!container) return;

  if (mountKey) {
    container.querySelectorAll(`[data-gui-mount="${CSS.escape(mountKey)}"]`).forEach(old => old.remove());
  }

  const wrapper = document.createElement('div');
  wrapper.innerHTML = sanitizeGuiHtml(rawHtml);

  const sanitizeElementStyles = (el: HTMLElement) => {
    if (!el) return;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'LINK') return;
    if (el.id) {
      const safeId = resolveSafeNewGuiId(el.id);
      if (!safeId) el.removeAttribute('id');
      else if (safeId !== el.id) el.id = safeId;
    }
    if (el.style) {
      if (!el.style.pointerEvents) {
        el.style.pointerEvents = 'auto';
      }
      if (el.style.position === 'fixed') {
        el.style.position = 'absolute';
      }
    }
    if (el.children) {
      Array.from(el.children).forEach((child: any) => sanitizeElementStyles(child));
    }
  };

  Array.from(wrapper.children).forEach((child: any) => {
    sanitizeElementStyles(child);
    if (mountKey && child.setAttribute) {
      child.setAttribute('data-gui-mount', mountKey);
    }
    const childId = child.id ? child.id.replace(/^#/, '') : null;
    if (childId && !RESERVED_DOM_IDS.has(childId)) {
      const existing = container.querySelector(`#${CSS.escape(childId)}`);
      if (existing) {
        existing.remove();
      }
    }
  });

  while (wrapper.firstChild) {
    container.appendChild(wrapper.firstChild);
  }
}

export function mountGuiHtmlFromSource(scriptSource: string, mountKey?: string): string {
  const { html } = parseGuiScriptSource(scriptSource);
  if (html) {
    mountHtmlSnippet(html, mountKey);
  }
  return html;
}

export function unmountHtmlSnippet(mountKey: string): void {
  if (!mountKey || typeof document === 'undefined') return;
  const container = getGuiOverlayContainer();
  if (!container) return;
  container.querySelectorAll(`[data-gui-mount="${CSS.escape(mountKey)}"]`).forEach(el => el.remove());
}

/**
 * Pins a GUI element inside the overlay container to a responsive position
 */
export function pinGuiElement(elementId: string, positionAnchor: string) {
  if (!isGuiRuntimeActive()) return;
  const targetId = String(elementId || '').replace(/^#/, '');
  if (!targetId) return;
  const applyPin = (el: HTMLElement) => {
    el.style.position = 'absolute';
    el.style.zIndex = '990';
    el.style.pointerEvents = 'auto';
    el.style.maxWidth = '100%';
    el.style.maxHeight = '100%';
    el.style.boxSizing = 'border-box';

    el.style.top = 'auto';
    el.style.bottom = 'auto';
    el.style.left = 'auto';
    el.style.right = 'auto';
    el.style.transform = 'none';

    const anchor = (positionAnchor || 'center').toLowerCase().trim().replace(/_/g, '-');

    switch (anchor) {
      case 'top-right':
      case 'topright':
        el.style.top = '20px';
        el.style.right = '20px';
        break;
      case 'top-left':
      case 'topleft':
        el.style.top = '20px';
        el.style.left = '20px';
        break;
      case 'top-center':
      case 'topcenter':
        el.style.top = '20px';
        el.style.left = '50%';
        el.style.transform = 'translateX(-50%)';
        break;
      case 'bottom-right':
      case 'bottomright':
        el.style.bottom = '80px';
        el.style.right = '20px';
        break;
      case 'bottom-left':
      case 'bottomleft':
        el.style.bottom = '80px';
        el.style.left = '20px';
        break;
      case 'bottom-center':
      case 'bottomcenter':
        el.style.bottom = '80px';
        el.style.left = '50%';
        el.style.transform = 'translateX(-50%)';
        break;
      case 'left-center':
      case 'leftcenter':
        el.style.top = '50%';
        el.style.left = '20px';
        el.style.transform = 'translateY(-50%)';
        break;
      case 'right-center':
      case 'rightcenter':
        el.style.top = '50%';
        el.style.right = '20px';
        el.style.transform = 'translateY(-50%)';
        break;
      case 'center':
      default:
        el.style.top = '50%';
        el.style.left = '50%';
        el.style.transform = 'translate(-50%, -50%)';
        break;
    }
  };

  const safeId = resolveSafeNewGuiId(targetId);
  if (!safeId || typeof document === 'undefined') return;
  const host = getGuiOverlayContainer();
  if (!host) return;
  let el = findGuiElement(safeId);
  if (!el) {
    el = document.createElement('div');
    el.id = safeId;
    el.style.backgroundColor = 'rgba(15, 20, 30, 0.85)';
    el.style.color = '#ffffff';
    el.style.padding = '10px 16px';
    el.style.borderRadius = '8px';
    el.style.fontFamily = 'Arial, sans-serif';
    el.style.fontWeight = 'bold';
    el.style.fontSize = '16px';
    host.appendChild(el);
  }
  if (el) {
    applyPin(el);
  }
}


export type GuiKind = 'screen' | 'frame' | 'label' | 'button' | 'image' | 'imagebutton' | 'input' | 'billboard' | 'message' | 'hint';

export const getGuiOverlayContainer = (): HTMLElement | null =>
  typeof document === 'undefined' ? null : document.getElementById('guiOverlayContainer');

const cssLength = (v: any): string => {
  if (typeof v === 'number') return `${v}px`;
  const str = String(v ?? '').trim();
  return /^-?\d+(\.\d+)?$/.test(str) ? `${str}px` : str;
};

/** Reads {x,y} / vec3 / array / "a,b" into two CSS lengths. */
const cssPair = (v: any): [string, string] | null => {
  if (v === null || v === undefined) return null;
  const t = luaToJs(v);
  if (Array.isArray(t)) {
    return [cssLength(t[0] ?? 0), cssLength(t[1] ?? 0)];
  }
  if (t && typeof t === 'object') return [cssLength(t.x ?? t.X ?? 0), cssLength(t.y ?? t.Y ?? 0)];
  if (typeof t === 'string' && t.includes(',')) { const [a, b] = t.split(','); return [cssLength(a), cssLength(b)]; }
  return null;
};

const withAlpha = (hex: string, transparency: number): string => {
  const c = hex.replace('#', '');
  const full = c.length === 3 ? c.split('').map(ch => ch + ch).join('') : c.padEnd(6, '0');
  const r = parseInt(full.slice(0, 2), 16), g = parseInt(full.slice(2, 4), 16), b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, 1 - transparency))})`;
};

const applyAnchor = (el: HTMLElement, anchor: string) => {
  const a = String(anchor || 'center').toLowerCase().trim().replace(/[_\s]/g, '-');
  el.style.position = 'absolute';
  el.style.top = el.style.bottom = el.style.left = el.style.right = 'auto';
  el.style.transform = 'none';
  const v = a.includes('top') ? 'top' : a.includes('bottom') ? 'bottom' : 'middle';
  const h = a.includes('left') ? 'left' : a.includes('right') ? 'right' : 'center';
  if (v === 'top') el.style.top = '12px'; else if (v === 'bottom') el.style.bottom = '12px'; else el.style.top = '50%';
  if (h === 'left') el.style.left = '12px'; else if (h === 'right') el.style.right = '12px'; else el.style.left = '50%';
  const tx = h === 'center' ? '-50%' : '0', ty = v === 'middle' ? '-50%' : '0';
  if (tx !== '0' || ty !== '0') el.style.transform = `translate(${tx}, ${ty})`;
};

/** Sets one logical property (text/color/size/position/...) on a GUI element created by createGuiElement. */
export function setGuiElementProp(el: HTMLElement, key: string, value: any) {
  const d = el.dataset;
  switch (key) {
    case 'text':
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.value = String(value ?? '');
      else el.textContent = String(value ?? '');
      break;
    case 'placeholder': if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.placeholder = String(value ?? ''); break;
    case 'textColor':
    case 'textColor3': el.style.color = resolveColorHex(value, '#ffffff'); break;
    case 'textSize':
    case 'fontSize': el.style.fontSize = cssLength(value); break;
    case 'color':
    case 'backgroundColor3':
    case 'transparency':
    case 'backgroundTransparency': {
      if (key === 'color' || key === 'backgroundColor3') d.bg = resolveColorHex(value, '#ffffff');
      else d.bgAlpha = String(Math.max(0, Math.min(1, Number(value) || 0)));
      if (d.bg !== undefined || d.bgAlpha !== undefined) el.style.background = withAlpha(d.bg || '#ffffff', Number(d.bgAlpha ?? 0));
      break;
    }
    case 'borderColor': el.style.border = `2px solid ${resolveColorHex(value, '#000000')}`; break;
    case 'borderSizePixel': {
      const px = Math.max(0, Number(value) || 0);
      if (px === 0) el.style.border = 'none';
      else el.style.borderWidth = `${px}px`;
      break;
    }
    case 'cornerRadius': el.style.borderRadius = cssLength(value); break;
    case 'zIndex': el.style.zIndex = String(Number(value) || 0); break;
    case 'visible':
    case 'enabled': {
      const show = Boolean(value);
      if (show) {
        if (el.style.display === 'none') {
          const orig = el.dataset.origDisplay;
          el.style.display = orig && orig !== 'none' ? orig : '';
        }
        if (typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'none') {
          const orig = el.dataset.origDisplay;
          el.style.display = orig && orig !== 'none' ? orig : 'block';
        }
      } else {
        if (el.style.display && el.style.display !== 'none') {
          el.dataset.origDisplay = el.style.display;
        }
        el.style.display = 'none';
      }
      break;
    }
    case 'anchor': applyAnchor(el, String(value)); break;
    case 'position': {
      const p = cssPair(value);
      if (p) { el.style.position = 'absolute'; el.style.left = p[0]; el.style.top = p[1]; el.style.right = el.style.bottom = 'auto'; }
      break;
    }
    case 'size': {
      const p = cssPair(value);
      if (p) { el.style.width = p[0]; el.style.height = p[1]; }
      break;
    }
    case 'image': {
      const raw = String(value ?? '').trim();
      const paint = (url: string) => {
        if (!el.isConnected) return;
        const safeUrl = url && isSafeAssetUrl(url) ? url : '';
        if (typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement) {
          el.src = safeUrl;
        } else if (el.tagName === 'IMG') {
          (el as HTMLImageElement).src = safeUrl;
        } else {
          el.style.backgroundImage = safeUrl ? `url("${safeUrl.replace(/"/g, '%22')}")` : '';
          el.style.backgroundSize = 'contain';
          el.style.backgroundRepeat = 'no-repeat';
          el.style.backgroundPosition = 'center';
        }
      };
      if (!raw) {
        paint('');
      } else {
        const imgGen = activeSession.sessionGeneration ?? 0;
        resolveBricklaAsset(raw).then(u => {
          if (!isGuiRuntimeActive(imgGen) || !el.isConnected) return;
          if (u) {
            paint(u);
          } else {
            console.warn(`[Gui] Could not resolve asset "${raw}" for image`);
          }
        }).catch(() => {});
      }
      break;
    }
  }
}

/**
 * Creates a GUI element inside `parentEl` (default: the guiOverlayContainer, so a session reset cleans it up).
 * Every direct child of the overlay gets pointer-events:auto, the container itself ignores the mouse.
 */
export function createGuiElement(kind: GuiKind, props: Record<string, any>, parentEl?: HTMLElement | null): HTMLElement | null {
  if (typeof document === 'undefined' || !isGuiRuntimeActive()) return null;
  const container = getGuiOverlayContainer();
  if (!container) return null;
  const host = (parentEl && container.contains(parentEl)) ? parentEl : container;
  const rawId = String(props.id || `gui_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).replace(/^#/, '');
  const id = resolveSafeNewGuiId(rawId);
  if (!id) return null;
  const tag = kind === 'input' ? 'input' : kind === 'button' || kind === 'imagebutton' ? 'button' : 'div';
  const el = document.createElement(tag) as HTMLElement;
  const existing = container.querySelector(`#${CSS.escape(id)}`);
  if (existing) {
    existing.remove();
  }
  el.id = id;
  el.style.boxSizing = 'border-box';
  el.style.position = 'absolute';
  el.style.pointerEvents = kind === 'screen' ? 'none' : 'auto';
  el.style.fontFamily = 'Arial, sans-serif';
  el.style.overflow = 'hidden';

  switch (kind) {
    case 'screen':
      el.style.inset = '0';
      el.style.width = '100%';
      el.style.height = '100%';
      break;
    case 'frame':
      el.style.width = '200px'; el.style.height = '120px';
      el.style.background = 'rgba(0,0,0,0.5)';
      break;
    case 'label':
      el.style.width = '200px'; el.style.height = '30px';
      el.style.color = '#fff'; el.style.fontSize = '16px'; el.style.display = 'flex';
      el.style.alignItems = 'center'; el.style.justifyContent = 'center'; el.style.textAlign = 'center';
      el.style.pointerEvents = 'none';
      break;
    case 'button':
    case 'imagebutton':
      el.style.width = '120px'; el.style.height = '36px';
      el.style.color = '#fff'; el.style.fontSize = '15px'; el.style.cursor = 'pointer';
      el.style.background = kind === 'button' ? 'rgba(40,40,40,0.9)' : 'transparent';
      el.style.border = kind === 'button' ? '2px solid #000' : 'none';
      el.style.borderRadius = '4px';
      break;
    case 'image':
      el.style.width = '100px'; el.style.height = '100px';
      break;
    case 'input':
      el.style.width = '200px'; el.style.height = '30px';
      el.style.background = '#000'; el.style.color = '#fff'; el.style.border = '1px solid #666';
      el.style.padding = '0 8px'; el.style.fontSize = '15px';
      break;
    case 'billboard':
      el.style.width = '160px'; el.style.height = '50px';
      el.style.color = '#fff'; el.style.fontSize = '16px'; el.style.fontWeight = 'bold';
      el.style.textShadow = '1px 1px 2px #000'; el.style.textAlign = 'center';
      el.style.display = 'none';
      el.style.pointerEvents = 'none';
      break;
    case 'message':
      el.style.left = '0'; el.style.right = '0'; el.style.top = '30%'; el.style.padding = '16px';
      el.style.background = 'rgba(0,0,0,0.65)'; el.style.color = '#fff'; el.style.fontSize = '26px';
      el.style.fontWeight = 'bold'; el.style.textAlign = 'center'; el.style.pointerEvents = 'none';
      break;
    case 'hint':
      el.style.left = '0'; el.style.right = '0'; el.style.top = '0'; el.style.padding = '7px 16px';
      el.style.background = 'rgba(0,0,0,0.75)'; el.style.color = '#fff'; el.style.fontSize = '14px';
      el.style.fontWeight = 'bold'; el.style.textAlign = 'center'; el.style.pointerEvents = 'none';
      break;
  }

  const order = ['color', 'transparency', 'textColor', 'textSize', 'borderColor', 'borderSizePixel', 'cornerRadius', 'zIndex', 'size', 'position', 'anchor', 'image', 'placeholder', 'text'];
  const merged: Record<string, any> = { ...props };
  if (merged.backgroundColor !== undefined && merged.color === undefined) merged.color = merged.backgroundColor;
  if (merged.BackgroundColor !== undefined && merged.color === undefined) merged.color = merged.BackgroundColor;
  if (merged.backgroundColor3 !== undefined && merged.color === undefined) merged.color = merged.backgroundColor3;
  if (merged.BackgroundColor3 !== undefined && merged.color === undefined) merged.color = merged.BackgroundColor3;
  if (merged.backgroundTransparency !== undefined && merged.transparency === undefined) merged.transparency = merged.backgroundTransparency;
  if (merged.BackgroundTransparency !== undefined && merged.transparency === undefined) merged.transparency = merged.BackgroundTransparency;
  if (merged.textColor3 !== undefined && merged.textColor === undefined) merged.textColor = merged.textColor3;
  if (merged.TextColor3 !== undefined && merged.textColor === undefined) merged.textColor = merged.TextColor3;
  if (merged.fontSize !== undefined && merged.textSize === undefined) merged.textSize = merged.fontSize;
  if (merged.FontSize !== undefined && merged.textSize === undefined) merged.textSize = merged.FontSize;
  if (merged.Text !== undefined && merged.text === undefined) merged.text = merged.Text;
  if (merged.TextSize !== undefined && merged.textSize === undefined) merged.textSize = merged.TextSize;
  if (merged.Size !== undefined && merged.size === undefined) merged.size = merged.Size;
  if (merged.Position !== undefined && merged.position === undefined) merged.position = merged.Position;
  if (merged.Image !== undefined && merged.image === undefined) merged.image = merged.Image;
  if (merged.ZIndex !== undefined && merged.zIndex === undefined) merged.zIndex = merged.ZIndex;
  order.forEach(k => { if (merged[k] !== undefined) setGuiElementProp(el, k, merged[k]); });
  if (merged.visible === false || merged.Visible === false || merged.enabled === false || merged.Enabled === false) {
    setGuiElementProp(el, 'visible', false);
  }
  host.appendChild(el);
  return el;
}

const serializeGuiVal = (val: any): any => {
  if (val === null || val === undefined) return val;
  if (typeof val !== 'object' && typeof val !== 'function') return val;
  if (val._isVec3) return { x: val.x, y: val.y, z: val.z };
  if (val._isColor) return typeof val.toHex === 'function' ? val.toHex() : resolveColorHex(val, '#ffffff');
  const jsVal = luaToJs(val);
  if (jsVal && typeof jsVal === 'object') {
    if (jsVal._isVec3) return { x: jsVal.x, y: jsVal.y, z: jsVal.z };
    if (jsVal._isColor) return typeof jsVal.toHex === 'function' ? jsVal.toHex() : resolveColorHex(jsVal, '#ffffff');
  }
  return jsVal;
};

const domSetText = (id: any, text: any) => {
  if (!isGuiRuntimeActive()) return;
  const safeId = resolveSafeNewGuiId(String(id || ''));
  if (!safeId || typeof document === 'undefined') return;
  const host = getGuiOverlayContainer();
  if (!host) return;
  const str = String(text ?? '');
  let el = findGuiElement(safeId);
  if (!el) {
    el = document.createElement('div');
    el.id = safeId;
    el.style.position = 'absolute';
    el.style.top = '20px';
    el.style.left = '20px';
    el.style.backgroundColor = 'rgba(15, 20, 30, 0.85)';
    el.style.border = '1px solid rgba(255, 255, 255, 0.25)';
    el.style.borderRadius = '6px';
    el.style.padding = '8px 14px';
    el.style.color = '#ffffff';
    el.style.fontFamily = 'Arial, sans-serif';
    el.style.fontSize = '15px';
    el.style.fontWeight = 'bold';
    el.style.textShadow = '1px 1px 2px #000';
    el.style.boxShadow = '0 4px 12px rgba(0,0,0,0.4)';
    el.style.zIndex = '990';
    el.style.pointerEvents = 'auto';
    host.appendChild(el);
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.value = str;
  } else {
    el.textContent = str;
  }
};

const domSetHtml = (id: any, htmlStr: any) => {
  if (!isGuiRuntimeActive()) return;
  const safeId = resolveSafeNewGuiId(String(id || ''));
  if (!safeId || typeof document === 'undefined') return;
  const str = String(htmlStr ?? '');
  const el = findGuiElement(safeId);
  if (el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      el.value = str;
    } else {
      el.innerHTML = sanitizeGuiHtml(str);
    }
  } else {
    domSetText(safeId, str);
    const retryEl = findGuiElement(safeId);
    if (retryEl && !(retryEl instanceof HTMLInputElement || retryEl instanceof HTMLTextAreaElement)) {
      retryEl.innerHTML = sanitizeGuiHtml(str);
    }
  }
};

const domSetVisible = (id: any, visible: any) => {
  if (!isGuiRuntimeActive()) return;
  const targetId = String(id || '').replace(/^#/, '');
  if (!targetId || typeof document === 'undefined') return;
  const isVis = visible !== undefined ? Boolean(visible) : true;
  const apply = (el: HTMLElement) => {
    if (isVis) {
      if (el.style.display === 'none') {
        const orig = el.dataset.origDisplay;
        el.style.display = orig && orig !== 'none' ? orig : '';
      }
      if (typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'none') {
        const orig = el.dataset.origDisplay;
        el.style.display = orig && orig !== 'none' ? orig : 'block';
      }
    } else {
      if (el.style.display && el.style.display !== 'none') {
        el.dataset.origDisplay = el.style.display;
      }
      el.style.display = 'none';
    }
  };
  const el = findGuiElement(targetId);
  if (el) {
    apply(el);
  } else {
    scheduleGuiRetry(() => {
      const retryEl = findGuiElement(targetId);
      if (retryEl) apply(retryEl);
    }, 50);
  }
};

const PX_STYLE_PROPS = new Set([
  'width', 'height', 'minwidth', 'maxwidth', 'minheight', 'maxheight',
  'top', 'left', 'right', 'bottom', 'fontsize', 'padding', 'paddingtop',
  'paddingbottom', 'paddingleft', 'paddingright', 'margin', 'margintop',
  'marginbottom', 'marginleft', 'marginright', 'borderradius', 'borderwidth', 'gap'
]);

const BLOCKED_STYLE_PROPS = new Set(['csstext', 'all', 'behavior', 'mozbinding']);

const domSetStyle = (id: any, property: any, value: any) => {
  if (!isGuiRuntimeActive()) return;
  const targetId = String(id || '').replace(/^#/, '');
  const prop = String(property || '').trim();
  if (!targetId || !prop || !/^[a-zA-Z-]+$/.test(prop) || typeof document === 'undefined') return;
  const normProp = prop.toLowerCase().replace(/-/g, '');
  if (BLOCKED_STYLE_PROPS.has(normProp)) return;

  let val = typeof value === 'number' && PX_STYLE_PROPS.has(normProp)
    ? `${value}px`
    : String(value ?? '');
  if (hasDangerousCssValue(val) || /[;\n\r{}]/.test(val)) return;
  if (normProp === 'position' && val.toLowerCase() === 'fixed') val = 'absolute';
  if (normProp === 'width' && val.toLowerCase() === '100vw') val = '100%';
  if (normProp === 'height' && val.toLowerCase() === '100vh') val = '100%';
  if (normProp === 'zindex') {
    const z = Number(val);
    if (isFinite(z)) val = String(Math.max(-100, Math.min(999, Math.floor(z))));
  }

  const apply = (el: HTMLElement) => {
    try {
      if (prop.includes('-')) {
        el.style.setProperty(prop, val);
      } else {
        (el.style as any)[prop] = val;
      }
    } catch {}
  };
  const el = findGuiElement(targetId);
  if (el) {
    apply(el);
  } else {
    scheduleGuiRetry(() => {
      const retryEl = findGuiElement(targetId);
      if (retryEl) apply(retryEl);
    }, 50);
  }
};

const domSetValue = (id: any, value: any) => {
  if (!isGuiRuntimeActive()) return;
  const targetId = String(id || '').replace(/^#/, '');
  if (!targetId || typeof document === 'undefined') return;
  const str = String(value ?? '');
  const el = findGuiElement(targetId) as HTMLInputElement | null;
  if (el) {
    el.value = str;
  } else {
    scheduleGuiRetry(() => {
      const retryEl = findGuiElement(targetId) as HTMLInputElement | null;
      if (retryEl) retryEl.value = str;
    }, 50);
  }
};

const domSendNotification = (titleArg: any, textArg?: any, imageArg?: any, durationArg?: any, callbackArg?: any) => {
  if (!isGuiRuntimeActive()) return;
  const title = String(titleArg ?? '').trim();
  const text = String(textArg ?? '').trim();
  if (!title && !text) return;
  const rawImage = imageArg ? String(imageArg).trim() : '';
  const durSec = Math.max(1, Number(durationArg ?? 5) || 5);
  if (typeof callbackArg === 'function') registerCallbackScope(callbackArg);
  const onClick = typeof callbackArg === 'function' ? () => callLuaCallback(callbackArg) : undefined;

  if (activeSession.onSendNotification) {
    activeSession.onSendNotification({
      title: title || 'Notification',
      text,
      image: rawImage,
      duration: durSec,
      onClick
    });
    return;
  }

  if (typeof document === 'undefined') return;
  const overlayHost = getGuiOverlayContainer();
  const root = overlayHost || document.body;
  let container = overlayHost
    ? (overlayHost.querySelector('#brickla_gui_notifications') as HTMLElement | null)
    : document.getElementById('brickla_gui_notifications');
  if (!container) {
    container = document.createElement('div');
    container.id = 'brickla_gui_notifications';
    container.style.position = overlayHost ? 'absolute' : 'fixed';
    container.style.bottom = '40px';
    container.style.right = '5px';
    container.style.display = 'flex';
    container.style.flexDirection = 'column-reverse';
    container.style.gap = '5px';
    container.style.zIndex = '99999';
    container.style.pointerEvents = 'none';
    root.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.style.width = '200px';
  toast.style.height = '70px';
  toast.style.backgroundColor = 'rgba(0, 0, 0, 0.72)';
  toast.style.border = '2px solid rgba(255, 255, 255, 0.22)';
  toast.style.borderRadius = '6px';
  toast.style.position = 'relative';
  toast.style.boxSizing = 'border-box';
  toast.style.fontFamily = 'Arial, sans-serif';
  toast.style.color = '#ffffff';
  toast.style.pointerEvents = 'auto';
  toast.style.cursor = onClick ? 'pointer' : 'default';
  toast.style.transition = 'transform 0.2s linear, opacity 0.2s linear';
  toast.style.transform = 'translateX(215px)';
  toast.style.overflow = 'hidden';

  const notifGen = activeSession.sessionGeneration ?? 0;
  const hasImage = Boolean(rawImage);
  if (hasImage) {
    const imgEl = document.createElement('img');
    imgEl.style.cssText = 'position:absolute;left:10px;top:10px;width:50px;height:50px;object-fit:cover;border-radius:2px;';
    if (isSafeAssetUrl(rawImage)) {
      imgEl.src = rawImage;
    } else {
      resolveBricklaAsset(rawImage).then(u => {
        if (isGuiRuntimeActive(notifGen) && u && isSafeAssetUrl(u) && imgEl.isConnected) imgEl.src = u;
      }).catch(() => {});
    }
    toast.appendChild(imgEl);
  }

  const titleEl = document.createElement('div');
  titleEl.style.cssText = hasImage
    ? 'position:absolute;left:70px;top:12px;width:124px;height:20px;font-weight:bold;font-size:16px;color:#f7f7f7;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'
    : 'position:absolute;left:10px;top:12px;width:180px;height:20px;font-weight:bold;font-size:17px;color:#f7f7f7;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  titleEl.textContent = title || 'Notification';
  toast.appendChild(titleEl);

  const textEl = document.createElement('div');
  textEl.style.cssText = hasImage
    ? 'position:absolute;left:70px;top:34px;width:124px;height:30px;font-size:13px;line-height:1.15;color:#ebebeb;overflow:hidden;'
    : 'position:absolute;left:10px;top:34px;width:180px;height:30px;font-size:13px;line-height:1.15;color:#ebebeb;text-align:center;overflow:hidden;';
  textEl.textContent = text;
  toast.appendChild(textEl);

  if (onClick) {
    toast.onclick = () => {
      if (!isGuiRuntimeActive(notifGen)) return;
      onClick();
      toast.remove();
    };
  }

  container.appendChild(toast);
  requestAnimationFrame(() => {
    if (!isGuiRuntimeActive(notifGen) || !toast.isConnected) return;
    toast.style.transform = 'translateX(0)';
  });

  scheduleGuiRetry(() => {
    toast.style.transform = 'translateX(215px)';
    scheduleGuiRetry(() => {
      toast.remove();
      if (container && container.childNodes.length === 0) {
        container.remove();
      }
    }, 220);
  }, durSec * 1000);
};

const domHint = (text: any, duration?: any) => {
  if (typeof document === 'undefined' || !isGuiRuntimeActive()) return;
  const msg = String(text ?? '');
  const durSec = Math.max(1, Number(duration ?? 5) || 5);
  const overlayHost = getGuiOverlayContainer();
  const root = overlayHost || document.body;

  let hintEl = overlayHost
    ? (overlayHost.querySelector('#brickla_gui_hint') as HTMLElement | null)
    : document.getElementById('brickla_gui_hint');
  if (!hintEl) {
    hintEl = document.createElement('div');
    hintEl.id = 'brickla_gui_hint';
    hintEl.style.position = overlayHost ? 'absolute' : 'fixed';
    hintEl.style.top = '0';
    hintEl.style.left = '0';
    hintEl.style.right = '0';
    hintEl.style.backgroundColor = 'rgba(0, 0, 0, 0.75)';
    hintEl.style.color = '#ffffff';
    hintEl.style.fontFamily = 'Arial, sans-serif';
    hintEl.style.fontSize = '14px';
    hintEl.style.fontWeight = 'bold';
    hintEl.style.textAlign = 'center';
    hintEl.style.padding = '7px 16px';
    hintEl.style.zIndex = '99998';
    hintEl.style.borderBottom = '1px solid rgba(255, 255, 255, 0.2)';
    hintEl.style.pointerEvents = 'none';
    hintEl.style.textShadow = '1px 1px 2px #000';
    hintEl.style.transition = 'opacity 0.25s ease';
    root.appendChild(hintEl);
  }

  hintEl.innerText = msg;
  hintEl.style.opacity = '1';

  const prevHintTimer = (hintEl as any)._hideTimer;
  if (prevHintTimer) clearTimeout(prevHintTimer);
  const timer = scheduleGuiRetry(() => {
    if (hintEl) {
      hintEl.style.opacity = '0';
      scheduleGuiRetry(() => hintEl?.remove(), 300);
    }
  }, durSec * 1000);
  (hintEl as any)._hideTimer = timer;
};

const domAnnounce = (text: any, duration?: any) => {
  if (typeof document === 'undefined' || !isGuiRuntimeActive()) return;
  const msg = String(text ?? '');
  if (!msg) return;
  const durSec = Math.max(1, Number(duration ?? 4) || 4);
  const overlayHost = getGuiOverlayContainer();
  const root = overlayHost || document.body;

  let announceEl = overlayHost
    ? (overlayHost.querySelector('#brickla_gui_announce') as HTMLElement | null)
    : document.getElementById('brickla_gui_announce');
  if (!announceEl) {
    announceEl = document.createElement('div');
    announceEl.id = 'brickla_gui_announce';
    announceEl.style.position = overlayHost ? 'absolute' : 'fixed';
    announceEl.style.top = '50%';
    announceEl.style.left = '50%';
    announceEl.style.transform = 'translate(-50%, -50%)';
    announceEl.style.minWidth = '360px';
    announceEl.style.maxWidth = '85vw';
    announceEl.style.backgroundColor = 'rgba(50, 50, 50, 0.85)';
    announceEl.style.border = '2px solid rgba(25, 25, 25, 0.9)';
    announceEl.style.borderRadius = '4px';
    announceEl.style.color = '#ffffff';
    announceEl.style.fontFamily = 'Arial, sans-serif';
    announceEl.style.fontSize = '28px';
    announceEl.style.fontWeight = 'bold';
    announceEl.style.textAlign = 'center';
    announceEl.style.padding = '20px 32px';
    announceEl.style.zIndex = '99998';
    announceEl.style.pointerEvents = 'none';
    announceEl.style.textShadow = '-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000';
    announceEl.style.transition = 'opacity 0.25s ease';
    root.appendChild(announceEl);
  }

  announceEl.innerText = msg;
  announceEl.style.opacity = '1';

  const prevAnnounceTimer = (announceEl as any)._hideTimer;
  if (prevAnnounceTimer) clearTimeout(prevAnnounceTimer);
  const timer = scheduleGuiRetry(() => {
    if (announceEl) {
      announceEl.style.opacity = '0';
      scheduleGuiRetry(() => announceEl?.remove(), 300);
    }
  }, durSec * 1000);
  (announceEl as any)._hideTimer = timer;
};

const domClearAll = () => {
  if (typeof document === 'undefined') return;
  const container = getGuiOverlayContainer();
  if (container) {
    ['#brickla_gui_hint', '#brickla_gui_announce'].forEach(sel => {
      const node = container.querySelector(sel) as any;
      if (node?._hideTimer) { clearTimeout(node._hideTimer); node._hideTimer = null; }
    });
    container.innerHTML = '';
  }
  ['brickla_gui_notifications', 'brickla_gui_hint', 'brickla_gui_announce', 'brickla_gui_prompt', 'brickla_gui_confirm'].forEach(id => {
    const node = document.getElementById(id) as any;
    if (node?._hideTimer) { clearTimeout(node._hideTimer); node._hideTimer = null; }
    node?.remove();
  });
};

const domRemove = (id: any) => {
  const targetId = String(id || '').replace(/^#/, '');
  if (!targetId || typeof document === 'undefined') return;
  const el = findGuiElement(targetId);
  if (el) el.remove();
};

export function applyGuiSyncMessage(payload: { op: string; args?: any[] }) {
  if (!payload || !payload.op || !isGuiRuntimeActive()) return;
  const args = Array.isArray(payload.args) ? payload.args : [];
  const prevSuppress = activeSession._suppressGuiSync;
  activeSession._suppressGuiSync = true;
  try {
    switch (payload.op) {
      case 'mountHtml':
        mountHtmlSnippet(String(args[1] ?? ''), args[0] ? String(args[0]) : undefined);
        break;
      case 'setText':
        domSetText(args[0], args[1]);
        break;
      case 'setHtml':
        domSetHtml(args[0], args[1]);
        break;
      case 'setVisible':
        domSetVisible(args[0], args[1]);
        break;
      case 'show':
        domSetVisible(args[0], true);
        break;
      case 'hide':
        domSetVisible(args[0], false);
        break;
      case 'setImage': {
        const cleanId = String(args[0] || '').replace(/^#/, '');
        const el = findGuiElement(cleanId);
        if (el) {
          setGuiElementProp(el, 'image', args[1]);
        } else if (typeof document !== 'undefined') {
          scheduleGuiRetry(() => {
            const retryEl = findGuiElement(cleanId);
            if (retryEl) setGuiElementProp(retryEl, 'image', args[1]);
          }, 50);
        }
        break;
      }
      case 'setStyle':
        domSetStyle(args[0], args[1], args[2]);
        break;
      case 'setValue':
        domSetValue(args[0], args[1]);
        break;
      case 'pin':
        pinGuiElement(String(args[0] || ''), String(args[1] || 'center'));
        break;
      case 'remove':
        domRemove(args[0]);
        break;
      case 'clearAll':
        domClearAll();
        break;
      case 'hint':
        domHint(args[0], args[1]);
        break;
      case 'announce':
        domAnnounce(args[0], args[1]);
        break;
      case 'notify':
      case 'sendNotification':
        domSendNotification(args[0], args[1], args[2], args[3]);
        break;
      case 'setProp': {
        const cleanId = String(args[0] || '').replace(/^#/, '');
        const key = String(args[1] || '');
        const val = args[2];
        const el = findGuiElement(cleanId);
        if (el) {
          setGuiElementProp(el, key, val);
        } else if (typeof document !== 'undefined') {
          scheduleGuiRetry(() => {
            const retryEl = findGuiElement(cleanId);
            if (retryEl) setGuiElementProp(retryEl, key, val);
          }, 50);
        }
        break;
      }
      case 'create': {
        const kind = args[0] as GuiKind;
        const props = (args[1] && typeof args[1] === 'object') ? args[1] : {};
        let host: HTMLElement | null = null;
        if (props.parentId && typeof document !== 'undefined') {
          host = findGuiElement(String(props.parentId).replace(/^#/, ''));
        }
        createGuiElement(kind, props, host);
        break;
      }
    }
  } catch (err) {
    console.error('[applyGuiSyncMessage]', payload.op, err);
  } finally {
    activeSession._suppressGuiSync = prevSuppress;
  }
}

/**
 * Creates the Gui API object exposed to Lua scripts
 */
export function createGuiApi() {
  activeSession.applyGuiSyncOp = applyGuiSyncMessage;

  const guiObj: any = {
    _id: 'GuiApi',
    _isSystemObject: true
  };

  const setTextImpl = (id: any, text: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    if (!targetId) return;
    const str = String(text ?? '');
    domSetText(targetId, str);
    emitGuiSync('setText', [targetId, str], true);
  };

  const setHtmlImpl = (id: any, htmlStr: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    if (!targetId) return;
    const str = String(htmlStr ?? '');
    domSetHtml(targetId, str);
    emitGuiSync('setHtml', [targetId, str], true);
  };

  const getTextImpl = (id: any): string => {
    const el = findGuiElement(id);
    if (!el) return '';
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value ?? '';
    return el.textContent ?? '';
  };

  const setVisibleImpl = (id: any, visible: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    if (!targetId) return;
    const isVis = visible !== undefined ? Boolean(visible) : true;
    const execPlr = activeSession._currentExecutingPlayer;
    if (
      execPlr?._remoteUid &&
      !activeSession._suppressGuiSync &&
      activeSession.isHostAuthority !== false &&
      activeSession.scriptExecutionScope === 'server'
    ) {
      emitGuiSync('setVisible', [targetId, isVis], false, execPlr._remoteUid);
      return;
    }
    domSetVisible(targetId, isVis);
    if (execPlr?._id !== 'PlayerLocal') {
      emitGuiSync('setVisible', [targetId, isVis], true);
    }
  };

  const setStyleImpl = (id: any, property: any, value: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    const prop = String(property || '').trim();
    if (!targetId || !prop) return;
    const serialized = serializeGuiVal(value);
    domSetStyle(targetId, prop, serialized);
    emitGuiSync('setStyle', [targetId, prop, serialized], true);
  };

  const setValueImpl = (id: any, value: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    if (!targetId) return;
    const str = String(value ?? '');
    domSetValue(targetId, str);
    emitGuiSync('setValue', [targetId, str], true);
  };

  const getValueImpl = (id: any): string => {
    const el = findGuiElement(id) as HTMLInputElement | null;
    return el ? (el.value ?? '') : '';
  };

  const onImpl = (id: any, event: any, callback: any) => {
    if (!isGuiRuntimeActive()) return;
    const targetId = String(id || '').replace(/^#/, '');
    const evt = String(event || 'click').toLowerCase();
    if (!targetId || typeof callback !== 'function') return;
    registerCallbackScope(callback);
    const listenerGen = activeSession.sessionGeneration ?? 0;

    const attachListener = () => {
      if (!isGuiRuntimeActive(listenerGen)) return true;
      const el = findGuiElement(targetId);
      if (!el) return false;

      el.style.pointerEvents = 'auto';

      if (!activeSession.guiListeners) activeSession.guiListeners = [];
      const existing = activeSession.guiListeners.find(
        (l: any) => l.elementId === targetId && l.eventName === evt && l.rawCallback === callback && l.el === el
      );
      if (existing) return true;

      const handler = (e: Event) => {
        if (!isGuiRuntimeActive(listenerGen)) return;
        e.stopPropagation();
        callLuaCallback(callback, {
          type: evt,
          targetId,
          value: (el as HTMLInputElement).value ?? ''
        });
      };

      el.addEventListener(evt, handler);
      activeSession.guiListeners.push({
        elementId: targetId,
        el,
        eventName: evt,
        handler,
        rawCallback: callback
      });
      return true;
    };

    if (!attachListener()) {
      scheduleGuiRetry(() => {
        if (!attachListener()) {
          scheduleGuiRetry(attachListener, 150);
        }
      }, 50);
    }
  };

  const pinImpl = (id: any, position: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    const pos = String(position || 'center');
    if (!targetId) return;
    pinGuiElement(targetId, pos);
    emitGuiSync('pin', [targetId, pos], true);
  };

  const sendNotificationImpl = (titleArg: any, textArg?: any, imageArg?: any, durationArg?: any, callbackArg?: any) => {
    const title = String(titleArg ?? '').trim();
    const text = String(textArg ?? '').trim();
    if (!title && !text) return;
    const image = imageArg ? String(imageArg) : '';
    const durSec = Math.max(1, Number(durationArg ?? 5) || 5);

    const execPlr = activeSession._currentExecutingPlayer;
    if (
      execPlr?._remoteUid &&
      !activeSession._suppressGuiSync &&
      activeSession.isHostAuthority !== false &&
      activeSession.scriptExecutionScope === 'server'
    ) {
      emitGuiSync('sendNotification', [title, text, image, durSec], false, execPlr._remoteUid);
      return;
    }

    domSendNotification(title, text, image, durSec, callbackArg);
    if (!execPlr || (execPlr._id !== 'PlayerLocal' && !execPlr._remoteUid)) {
      emitGuiSync('sendNotification', [title, text, image, durSec], false);
    }
  };

  const notifyImpl = (arg1: any, arg2?: any, arg3?: any, arg4?: any, arg5?: any) => {
    // Support both Gui:notify("Text", 5) and Gui:notify("Title", "Text", "image", 5, cb)
    if (typeof arg2 === 'string' && isNaN(Number(arg2))) {
      sendNotificationImpl(arg1, arg2, arg3, arg4, arg5);
    } else {
      const lang = typeof localStorage !== 'undefined' ? localStorage.getItem('brickla-lang') : 'pt';
      const defaultTitle = lang === 'en' ? 'Notification' : 'Notificação';
      sendNotificationImpl(defaultTitle, arg1, '', arg2, arg3);
    }
  };

  const hintImpl = (text: any, duration?: any) => {
    const msg = String(text ?? '');
    const durSec = Math.max(1, Number(duration ?? 5) || 5);
    domHint(msg, durSec);
    emitGuiSync('hint', [msg, durSec], false);
  };

  const announceImpl = (text: any, duration?: any) => {
    const msg = String(text ?? '');
    if (!msg) return;
    const durSec = Math.max(1, Number(duration ?? 4) || 4);
    domAnnounce(msg, durSec);
    emitGuiSync('announce', [msg, durSec], false);
  };

  const promptImpl = (title: any, placeholder?: any, callback?: any) => {
    if (typeof document === 'undefined' || !isGuiRuntimeActive()) return;
    assertScope(
      { scope: activeSession.scriptExecutionScope, scriptId: activeSession.scriptExecutionId, scriptName: activeSession.scriptExecutionName },
      'Gui.prompt',
      'client',
      (msg, src, sName) => pushDevConsoleLog(msg, 'warning', src, sName)
    );
    const titleStr = String(title ?? 'Input');
    const cb = typeof placeholder === 'function' ? placeholder : callback;
    if (typeof cb === 'function') registerCallbackScope(cb);
    const phStr = typeof placeholder === 'function' ? '' : String(placeholder ?? '');

    const overlayHost = getGuiOverlayContainer();
    const existing = overlayHost
      ? overlayHost.querySelector('#brickla_gui_prompt')
      : document.getElementById('brickla_gui_prompt');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'brickla_gui_prompt';
    overlay.style.position = overlayHost ? 'absolute' : 'fixed';
    overlay.style.inset = '0';
    overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.55)';
    overlay.style.zIndex = '99999';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.pointerEvents = 'auto';

    const box = document.createElement('div');
    box.style.width = '360px';
    box.style.maxWidth = '90vw';
    box.style.backgroundColor = 'rgba(65, 65, 65, 0.95)';
    box.style.border = '2px solid #222222';
    box.style.borderRadius = '5px';
    box.style.padding = '20px';
    box.style.fontFamily = 'Arial, sans-serif';
    box.style.color = '#ffffff';
    box.style.display = 'flex';
    box.style.flexDirection = 'column';
    box.style.alignItems = 'center';
    box.style.gap = '14px';

    const label = document.createElement('div');
    label.style.fontSize = '18px';
    label.style.fontWeight = 'bold';
    label.style.textAlign = 'center';
    label.style.textShadow = '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000';
    label.innerText = titleStr;

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = phStr;
    input.style.width = '100%';
    input.style.padding = '8px 10px';
    input.style.fontSize = '16px';
    input.style.backgroundColor = '#000000';
    input.style.color = '#ffffff';
    input.style.border = '1px solid #666666';
    input.style.borderRadius = '3px';
    input.style.boxSizing = 'border-box';
    input.style.fontFamily = 'Arial, sans-serif';

    const btnRow = document.createElement('div');
    btnRow.style.display = 'flex';
    btnRow.style.gap = '12px';
    btnRow.style.width = '100%';
    btnRow.style.justifyContent = 'center';

    const makeBtn = (txt: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerText = txt;
      b.style.flex = '1';
      b.style.padding = '10px 0';
      b.style.backgroundColor = '#000000';
      b.style.border = '2px solid #000000';
      b.style.borderRadius = '5px';
      b.style.color = '#ffffff';
      b.style.fontFamily = 'Arial, sans-serif';
      b.style.fontSize = '16px';
      b.style.fontWeight = 'bold';
      b.style.cursor = 'pointer';
      b.onmouseenter = () => { b.style.borderColor = '#ff0000'; };
      b.onmouseleave = () => { b.style.borderColor = '#000000'; };
      return b;
    };

    const okBtn = makeBtn('OK');
    const cancelBtn = makeBtn('Cancelar');

    const submit = () => {
      const val = input.value;
      overlay.remove();
      if (typeof cb === 'function') {
        callLuaCallback(cb, val);
      }
    };

    okBtn.onclick = submit;
    cancelBtn.onclick = () => overlay.remove();
    input.onkeydown = (e) => {
      if (e.key === 'Enter') submit();
      if (e.key === 'Escape') overlay.remove();
    };

    btnRow.appendChild(okBtn);
    btnRow.appendChild(cancelBtn);
    box.appendChild(label);
    box.appendChild(input);
    box.appendChild(btnRow);
    overlay.appendChild(box);
    (overlayHost || document.body).appendChild(overlay);
    scheduleGuiRetry(() => { if (input.isConnected) input.focus(); }, 30);
  };

  const confirmImpl = (titleArg: any, messageArg?: any, callbackArg?: any) => {
    if (typeof document === 'undefined' || !isGuiRuntimeActive()) return;
    assertScope(
      { scope: activeSession.scriptExecutionScope, scriptId: activeSession.scriptExecutionId, scriptName: activeSession.scriptExecutionName },
      'Gui.confirm',
      'client',
      (msg, src, sName) => pushDevConsoleLog(msg, 'warning', src, sName)
    );
    const title = String(titleArg ?? 'Confirmação');
    const msg = typeof messageArg === 'function' ? title : String(messageArg ?? title);
    const cb = typeof messageArg === 'function' ? messageArg : callbackArg;
    if (typeof cb === 'function') registerCallbackScope(cb);

    const overlayHost = getGuiOverlayContainer();
    const existing = overlayHost
      ? overlayHost.querySelector('#brickla_gui_confirm')
      : document.getElementById('brickla_gui_confirm');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'brickla_gui_confirm';
    overlay.style.position = overlayHost ? 'absolute' : 'fixed';
    overlay.style.inset = '0';
    overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.6)';
    overlay.style.zIndex = '99999';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.pointerEvents = 'auto';

    const box = document.createElement('div');
    box.style.width = '380px';
    box.style.maxWidth = '90vw';
    box.style.backgroundColor = 'rgba(35, 35, 45, 0.95)';
    box.style.border = '2px solid #3399ff';
    box.style.borderRadius = '8px';
    box.style.padding = '20px';
    box.style.fontFamily = 'Arial, sans-serif';
    box.style.color = '#ffffff';
    box.style.display = 'flex';
    box.style.flexDirection = 'column';
    box.style.alignItems = 'center';
    box.style.gap = '16px';
    box.style.boxShadow = '0 8px 24px rgba(0,0,0,0.6)';

    const label = document.createElement('div');
    label.style.fontSize = '18px';
    label.style.fontWeight = 'bold';
    label.style.textAlign = 'center';
    label.innerText = msg;

    const btnRow = document.createElement('div');
    btnRow.style.display = 'flex';
    btnRow.style.gap = '12px';
    btnRow.style.width = '100%';

    const makeBtn = (txt: string, color: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerText = txt;
      b.style.flex = '1';
      b.style.padding = '10px 0';
      b.style.backgroundColor = color;
      b.style.border = 'none';
      b.style.borderRadius = '5px';
      b.style.color = '#ffffff';
      b.style.fontFamily = 'Arial, sans-serif';
      b.style.fontSize = '15px';
      b.style.fontWeight = 'bold';
      b.style.cursor = 'pointer';
      return b;
    };

    const yesBtn = makeBtn('Sim', '#3399ff');
    const noBtn = makeBtn('Não', '#444444');

    yesBtn.onclick = () => {
      overlay.remove();
      if (typeof cb === 'function') callLuaCallback(cb, true);
    };
    noBtn.onclick = () => {
      overlay.remove();
      if (typeof cb === 'function') callLuaCallback(cb, false);
    };

    btnRow.appendChild(yesBtn);
    btnRow.appendChild(noBtn);
    box.appendChild(label);
    box.appendChild(btnRow);
    overlay.appendChild(box);
    (overlayHost || document.body).appendChild(overlay);
  };

  const clearAllImpl = () => {
    domClearAll();
    emitGuiSync('clearAll', [], true);
  };

  const removeImpl = (id: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    if (!targetId) return;
    domRemove(targetId);
    emitGuiSync('remove', [targetId], true);
  };

  const setPropAndSync = (targetId: string, key: string, rawVal: any) => {
    const cleanId = String(targetId || '').replace(/^#/, '');
    if (!cleanId) return;
    const el = findGuiElement(cleanId);
    if (el) {
      setGuiElementProp(el, key, rawVal);
    } else if (typeof document !== 'undefined') {
      scheduleGuiRetry(() => {
        const retryEl = findGuiElement(cleanId);
        if (retryEl) setGuiElementProp(retryEl, key, rawVal);
      }, 50);
    }
    emitGuiSync('setProp', [cleanId, key, serializeGuiVal(rawVal)], true);
  };

  const getImpl = (id: any) => {
    const targetId = String(id || '').replace(/^#/, '');
    const resolveEl = () => findGuiElement(targetId);
    const elemProxy: any = {
      _id: `GuiElement_${targetId}`,
      _isSystemObject: true,
      id: targetId,
      get _guiEl() { return resolveEl(); },
      get text() { return getTextImpl(targetId); },
      set text(v: any) { setTextImpl(targetId, v); },
      get Text() { return getTextImpl(targetId); },
      set Text(v: any) { setTextImpl(targetId, v); },
      get value() { return getValueImpl(targetId); },
      set value(v: any) { setValueImpl(targetId, v); },
      get Value() { return getValueImpl(targetId); },
      set Value(v: any) { setValueImpl(targetId, v); },
      get visible() {
        const el = resolveEl();
        return el ? el.style.display !== 'none' : false;
      },
      set visible(v: any) { setVisibleImpl(targetId, v); },
      get Visible() {
        const el = resolveEl();
        return el ? el.style.display !== 'none' : false;
      },
      set Visible(v: any) { setVisibleImpl(targetId, v); },
      get enabled() { return elemProxy.visible; },
      set enabled(v: any) { setVisibleImpl(targetId, v); },
      get Enabled() { return elemProxy.visible; },
      set Enabled(v: any) { setVisibleImpl(targetId, v); }
    };

    elemProxy.setText = bindGuiMethod(elemProxy, (text: any) => setTextImpl(targetId, text));
    elemProxy.SetText = elemProxy.setText;
    elemProxy.setHtml = bindGuiMethod(elemProxy, (htmlStr: any) => setHtmlImpl(targetId, htmlStr));
    elemProxy.SetHtml = elemProxy.setHtml;
    elemProxy.getText = bindGuiMethod(elemProxy, () => getTextImpl(targetId));
    elemProxy.GetText = elemProxy.getText;
    elemProxy.setVisible = bindGuiMethod(elemProxy, (vis: any) => setVisibleImpl(targetId, vis));
    elemProxy.SetVisible = elemProxy.setVisible;
    elemProxy.show = bindGuiMethod(elemProxy, () => setVisibleImpl(targetId, true));
    elemProxy.Show = elemProxy.show;
    elemProxy.hide = bindGuiMethod(elemProxy, () => setVisibleImpl(targetId, false));
    elemProxy.Hide = elemProxy.hide;
    elemProxy.setStyle = bindGuiMethod(elemProxy, (prop: any, val: any) => setStyleImpl(targetId, prop, val));
    elemProxy.SetStyle = elemProxy.setStyle;
    elemProxy.setValue = bindGuiMethod(elemProxy, (val: any) => setValueImpl(targetId, val));
    elemProxy.SetValue = elemProxy.setValue;
    elemProxy.getValue = bindGuiMethod(elemProxy, () => getValueImpl(targetId));
    elemProxy.GetValue = elemProxy.getValue;
    elemProxy.setSize = bindGuiMethod(elemProxy, (...a: any[]) => {
      setPropAndSync(targetId, 'size', a.length > 1 ? { x: a[0], y: a[1] } : a[0]);
    });
    elemProxy.SetSize = elemProxy.setSize;
    elemProxy.setPosition = bindGuiMethod(elemProxy, (...a: any[]) => {
      setPropAndSync(targetId, 'position', a.length > 1 ? { x: a[0], y: a[1] } : a[0]);
    });
    elemProxy.SetPosition = elemProxy.setPosition;
    elemProxy.setColor = bindGuiMethod(elemProxy, (c: any) => setPropAndSync(targetId, 'color', c));
    elemProxy.SetColor = elemProxy.setColor;
    elemProxy.setTransparency = bindGuiMethod(elemProxy, (t: any) => setPropAndSync(targetId, 'transparency', t));
    elemProxy.setBorderColor = bindGuiMethod(elemProxy, (c: any) => setPropAndSync(targetId, 'borderColor', c));
    elemProxy.setCornerRadius = bindGuiMethod(elemProxy, (r: any) => setPropAndSync(targetId, 'cornerRadius', r));
    elemProxy.setTextColor = bindGuiMethod(elemProxy, (c: any) => setPropAndSync(targetId, 'textColor', c));
    elemProxy.setTextSize = bindGuiMethod(elemProxy, (s: any) => setPropAndSync(targetId, 'textSize', s));
    elemProxy.setImage = bindGuiMethod(elemProxy, (u: any) => setPropAndSync(targetId, 'image', u));
    elemProxy.SetImage = elemProxy.setImage;
    elemProxy.on = bindGuiMethod(elemProxy, (evt: any, cb: any) => onImpl(targetId, evt, cb));
    elemProxy.On = elemProxy.on;
    elemProxy.onClick = bindGuiMethod(elemProxy, (cb: any) => onImpl(targetId, 'click', cb));
    elemProxy.OnClick = elemProxy.onClick;
    elemProxy.onTextChanged = bindGuiMethod(elemProxy, (cb: any) => onImpl(targetId, 'input', cb));
    elemProxy.pin = bindGuiMethod(elemProxy, (pos: any) => pinImpl(targetId, pos));
    elemProxy.Pin = elemProxy.pin;
    elemProxy.remove = bindGuiMethod(elemProxy, () => removeImpl(targetId));
    elemProxy.Remove = elemProxy.remove;
    elemProxy.destroy = elemProxy.remove;
    elemProxy.Destroy = elemProxy.remove;

    return new Proxy(elemProxy, {
      set(target, prop, value) {
        const key = String(prop);
        const lowerKey = key.toLowerCase();
        const propMap: Record<string, string> = {
          text: 'text', textcontent: 'text',
          value: 'value',
          visible: 'visible', enabled: 'enabled',
          color: 'color', backgroundcolor: 'color', backgroundcolor3: 'color',
          transparency: 'transparency', backgroundtransparency: 'transparency',
          textcolor: 'textColor', textcolor3: 'textColor',
          textsize: 'textSize', fontsize: 'textSize',
          bordercolor: 'borderColor',
          bordersizepixel: 'borderSizePixel',
          cornerradius: 'cornerRadius',
          zindex: 'zIndex',
          size: 'size',
          position: 'position',
          anchor: 'anchor',
          image: 'image',
          placeholder: 'placeholder'
        };
        const mapped = propMap[lowerKey];
        if (mapped) {
          if (mapped === 'text') setTextImpl(targetId, value);
          else if (mapped === 'value') setValueImpl(targetId, value);
          else if (mapped === 'visible' || mapped === 'enabled') setVisibleImpl(targetId, value);
          else setPropAndSync(targetId, mapped, value);
          return true;
        }
        target[prop] = value;
        return true;
      }
    });
  };

  guiObj.setText = bindGuiMethod(guiObj, setTextImpl);
  guiObj.SetText = guiObj.setText;
  guiObj.getText = bindGuiMethod(guiObj, getTextImpl);
  guiObj.GetText = guiObj.getText;
  guiObj.setVisible = bindGuiMethod(guiObj, setVisibleImpl);
  guiObj.SetVisible = guiObj.setVisible;
  guiObj.show = bindGuiMethod(guiObj, (id: any) => setVisibleImpl(id, true));
  guiObj.Show = guiObj.show;
  guiObj.hide = bindGuiMethod(guiObj, (id: any) => setVisibleImpl(id, false));
  guiObj.Hide = guiObj.hide;
  guiObj.setStyle = bindGuiMethod(guiObj, setStyleImpl);
  guiObj.SetStyle = guiObj.setStyle;
  guiObj.setValue = bindGuiMethod(guiObj, setValueImpl);
  guiObj.SetValue = guiObj.setValue;
  guiObj.getValue = bindGuiMethod(guiObj, getValueImpl);
  guiObj.GetValue = guiObj.getValue;
  guiObj.on = bindGuiMethod(guiObj, onImpl);
  guiObj.On = guiObj.on;
  guiObj.onClick = bindGuiMethod(guiObj, (id: any, cb: any) => onImpl(id, 'click', cb));
  guiObj.OnClick = guiObj.onClick;
  guiObj.pin = bindGuiMethod(guiObj, pinImpl);
  guiObj.Pin = guiObj.pin;
  guiObj.remove = bindGuiMethod(guiObj, removeImpl);
  guiObj.Remove = guiObj.remove;
  guiObj.destroy = guiObj.remove;
  guiObj.Destroy = guiObj.remove;
  guiObj.clearAll = bindGuiMethod(guiObj, clearAllImpl);
  guiObj.ClearAll = guiObj.clearAll;
  guiObj.notify = bindGuiMethod(guiObj, notifyImpl);
  guiObj.Notify = guiObj.notify;
  guiObj.sendNotification = bindGuiMethod(guiObj, sendNotificationImpl);
  guiObj.SendNotification = guiObj.sendNotification;
  guiObj.hint = bindGuiMethod(guiObj, hintImpl);
  guiObj.Hint = guiObj.hint;
  guiObj.announce = bindGuiMethod(guiObj, announceImpl);
  guiObj.Announce = guiObj.announce;
  guiObj.prompt = bindGuiMethod(guiObj, promptImpl);
  guiObj.Prompt = guiObj.prompt;
  guiObj.confirm = bindGuiMethod(guiObj, confirmImpl);
  guiObj.Confirm = guiObj.confirm;

  const setPropertyImpl = (id: any, prop: any, val: any) => {
    const p = String(prop || '').toLowerCase();
    if (p === 'text') return setTextImpl(id, val);
    if (p === 'html') return setHtmlImpl(id, val);
    if (p === 'value') return setValueImpl(id, val);
    if (p === 'visible' || p === 'enabled') return setVisibleImpl(id, Boolean(val));
    if (p === 'size' || p === 'position' || p === 'color' || p === 'transparency' || p === 'image' || p === 'textcolor' || p === 'textsize' || p === 'bordercolor' || p === 'cornerradius') {
      const keyMap: Record<string, string> = { textcolor: 'textColor', textsize: 'textSize', bordercolor: 'borderColor', cornerradius: 'cornerRadius' };
      setPropAndSync(String(id || ''), keyMap[p] || p, val);
      return;
    }
    return setStyleImpl(id, prop, val);
  };
  guiObj.set = bindGuiMethod(guiObj, setPropertyImpl);
  guiObj.Set = guiObj.set;
  guiObj.get = bindGuiMethod(guiObj, (id: any, prop?: any) => {
    if (prop !== undefined && prop !== null) {
      const p = String(prop || '').toLowerCase();
      if (p === 'text' || p === 'html') return getTextImpl(id);
      if (p === 'value') return getValueImpl(id);
    }
    return getImpl(id);
  });
  guiObj.Get = guiObj.get;

  // Gui:create("screen" | "frame" | "label" | "button" | "image" | "input", props) -> element proxy (same API as Gui:get(id))
  const KIND_ALIASES: Record<string, GuiKind> = {
    screen: 'screen', screengui: 'screen', frame: 'frame', label: 'label', textlabel: 'label', button: 'button',
    textbutton: 'button', image: 'image', imagelabel: 'image', imagebutton: 'imagebutton', input: 'input', textbox: 'input'
  };
  guiObj.create = bindGuiMethod(guiObj, (kindArg: any, propsArg?: any) => {
    const kind = KIND_ALIASES[String(kindArg ?? 'frame').toLowerCase()];
    if (!kind) return null;
    const props = luaToJs(propsArg) || {};
    let host: HTMLElement | null = null;
    let parentId: string | undefined;
    const parent = props.parent ?? props.Parent;
    if (typeof parent === 'string') {
      parentId = parent.replace(/^#/, '');
      host = findGuiElement(parentId);
    } else if (parent?._guiEl) {
      host = parent._guiEl;
      parentId = parent._guiEl.id;
    } else if (parent?.id && typeof parent.id === 'string') {
      parentId = parent.id.replace(/^#/, '');
      host = findGuiElement(parentId);
    }
    const rawAssignedId = String(props.id || `gui_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).replace(/^#/, '');
    const safeAssignedId = resolveSafeNewGuiId(rawAssignedId);
    if (!safeAssignedId) return null;
    props.id = safeAssignedId;
    const el = createGuiElement(kind, props, host);
    if (!el) return null;

    const cleanProps: Record<string, any> = {};
    Object.keys(props).forEach(k => {
      if (k === 'parent' || k === 'Parent') return;
      cleanProps[k] = serializeGuiVal(props[k]);
    });
    if (parentId) cleanProps.parentId = parentId;
    emitGuiSync('create', [kind, cleanProps], true);

    return getImpl(el.id);
  });
  guiObj.Create = guiObj.create;
  guiObj.setHtml = bindGuiMethod(guiObj, setHtmlImpl);
  guiObj.SetHtml = guiObj.setHtml;
  guiObj.setImage = bindGuiMethod(guiObj, (id: any, url: any) => setPropAndSync(String(id || ''), 'image', url));
  guiObj.SetImage = guiObj.setImage;
  guiObj.setSize = bindGuiMethod(guiObj, (id: any, ...a: any[]) => {
    setPropAndSync(String(id || ''), 'size', a.length > 1 ? { x: a[0], y: a[1] } : a[0]);
  });
  guiObj.SetSize = guiObj.setSize;
  guiObj.setPosition = bindGuiMethod(guiObj, (id: any, ...a: any[]) => {
    setPropAndSync(String(id || ''), 'position', a.length > 1 ? { x: a[0], y: a[1] } : a[0]);
  });
  guiObj.SetPosition = guiObj.setPosition;
  guiObj.setColor = bindGuiMethod(guiObj, (id: any, c: any) => setPropAndSync(String(id || ''), 'color', c));
  guiObj.SetColor = guiObj.setColor;

  return guiObj;
}
