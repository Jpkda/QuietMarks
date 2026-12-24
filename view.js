const paths = {
    select: 'M3 6l2 2 4-5M12 6h9M3 16l2 2 4-5M12 16h9',
    duplicates: 'M8 8h12v13H8zM16 5V3H4v13h1',
    search: 'M19 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM17 16l5 5',
    close: 'M5 5l14 14M5 19 19 5',
    plus: 'M12 4v16M4 12h16',
    moon: 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
    folder: 'M3 5a1 1 0 0 1 1-1h6l3 3h7a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z',
    rows: 'M3 5h18M3 12h18M3 19h18',
    settings: 'M3 6h4m4 0h10M3 12h12m4 0h2M3 18h6m4 0h8M11 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0M19 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0M13 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
    next: 'm9 5 7 7-7 7',
    lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
};

export const $ = selector => document.querySelector(selector);

export function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', name);
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', paths[name]);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('fill', 'none');
    svg.append(path);
    return svg;
}

export function button(text, action, className = '') {
    const node = document.createElement('button');
    node.textContent = text;
    node.className = className;
    node.onclick = action;
    return node;
}

let iconContext;
function iconPixels(img) {
    if (!iconContext) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        iconContext = canvas.getContext('2d', { willReadFrequently: true });
    }
    iconContext.clearRect(0, 0, 16, 16);
    iconContext.drawImage(img, 0, 0, 16, 16);
    return new Uint32Array(iconContext.getImageData(0, 0, 16, 16).data.buffer);
}

function iconURL(address) {
    const url = new URL(chrome.runtime.getURL('/_favicon/'));
    url.searchParams.set('pageUrl', address);
    url.searchParams.set('size', '32');
    return url.href;
}

let placeholder;
const pendingIcons = new WeakMap();
const cachedIcons = new Map();

function letterIcon(item) {
    const fallback = document.createElement('b');
    fallback.className = 'letter';
    fallback.setAttribute('aria-hidden', 'true');
    const host = item.url.match(/^https?:\/\/(?:www\.)?([^/?#]+)/i)?.[1] || '';
    const name = item.title?.trim() || host || item.url || '?';
    fallback.textContent = String.fromCodePoint(name.codePointAt(0)).toUpperCase();
    let hash = 0;
    for (const ch of host || name.slice(0, 32)) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    fallback.style.backgroundColor = 'hsl(' + (hash % 360) + ' 48% 40%)';
    return fallback;
}

export async function prepareIcons(grid) {
    const pending = [];
    for (const img of grid.querySelectorAll('img')) {
        const rect = img.getBoundingClientRect();
        if (rect.left >= innerWidth) break;
        if (rect.right <= 0 || !pendingIcons.has(img)) continue;
        img.loading = 'eager';
        pending.push(pendingIcons.get(img));
    }
    // 只短暂等待首屏，慢图标继续显示首字。
    if (pending.length) await Promise.race([Promise.all(pending), new Promise(resolve => setTimeout(resolve, 60))]);
}

export function favicon(item) {
    const cached = cachedIcons.get(item.url);
    if (cached) {
        cachedIcons.delete(item.url);
        cachedIcons.set(item.url, cached);
        return cached.cloneNode(false);
    }
    const fallback = letterIcon(item);
    if (cached === null || !/^https?:/i.test(item.url)) return fallback;
    const img = new Image(18, 18);
    img.alt = '';
    img.loading = 'lazy';
    fallback.append(img);
    // Chrome 在没有缓存时也可能成功返回通用图标。仅查询扩展内部接口。
    if (!placeholder) {
        const probe = new Image();
        probe.src = iconURL('https://quietmarks.invalid/');
        placeholder = probe.decode().then(() => iconPixels(probe)).catch(() => null);
    }
    pendingIcons.set(img, new Promise(resolve => {
        function finish(valid) {
            img.onload = img.onerror = null;
            pendingIcons.delete(img);
            if (valid) {
                img.loading = 'eager';
                fallback.replaceWith(img);
            } else img.remove();
            // 只持有独立图片，避免通过父节点保留整个旧目录和事件处理器。
            if (!cachedIcons.has(item.url)) {
                if (cachedIcons.size >= 512) cachedIcons.delete(cachedIcons.keys().next().value);
                cachedIcons.set(item.url, valid ? img.cloneNode(false) : null);
            }
            resolve();
        }
        img.onerror = () => finish(false);
        img.onload = async () => {
            const pixels = await placeholder;
            const known = cachedIcons.get(item.url);
            if (known !== undefined) return finish(!!known);
            let valid;
            try {
                valid = !pixels || iconPixels(img).some((pixel, index) => pixel !== pixels[index]);
            } catch {
                valid = false;
            }
            finish(valid);
        };
    }));
    img.src = iconURL(item.url);
    return fallback;
}

export function place(node, x, y, alternate) {
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    if (x + w > innerWidth && alternate !== undefined) x = alternate - w;
    node.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
    node.style.top = Math.max(6, Math.min(y, innerHeight - h - 6)) + 'px';
}

let toastTimer;
export function notify(text, undo) {
    const toast = $('#toast');
    const action = $('#toast button');
    clearTimeout(toastTimer);
    $('#toast span').textContent = text;
    action.hidden = !undo;
    action.onclick = () => {
        toast.hidden = true;
        undo();
    };
    toast.hidden = false;
    toastTimer = setTimeout(() => {
        toast.hidden = true;
        action.onclick = null;
    }, undo ? 8000 : 3800);
}

export async function preferences(reflow) {
    const root = document.documentElement;
    function apply({ compact, dark }) {
        root.classList.toggle('compact', compact);
        root.classList.toggle('dark', dark);
    }
    const display = await chrome.storage.local.get({
        compact: true, dark: matchMedia('(prefers-color-scheme: dark)').matches,
        columnWidth: 0, windowColumnWidth: null, nativeColumnWidth: null, fontSize: 14, popupMode: 'window',
        openMode: 'current', keepOpen: true, wheelScroll: true, middleFolder: true,
        checkDuplicates: true, rememberFolder: true, lastFolderId: null, browseState: null, hoverDelay: 220,
    });
    // 旧版只有一个列宽。未设置时继承旧值，显式保存的 0 表示独立使用自动适配。
    display.windowColumnWidth ??= display.columnWidth;
    display.nativeColumnWidth ??= display.columnWidth;
    apply(display);
    const dialog = $('#settingsDialog');
    const widths = dialog.querySelectorAll('.widths input');
    const toggles = dialog.querySelectorAll('#operations input[type=checkbox]');
    for (const field of widths) {
        field.nextElementSibling.onclick = () => {
            field.value = '';
            field.focus();
        };
    }
    $('#settingsButton').onclick = () => {
        for (const field of widths) field.value = display[field.id] || '';
        for (const field of toggles) field.checked = display[field.id];
        $('#openMode').value = display.openMode;
        $('#hoverDelay').value = display.hoverDelay;
        $('#fontSize').value = display.fontSize;
        $('#theme').value = display.dark ? 'dark' : 'light';
        $('#density').value = display.compact ? 'compact' : 'loose';
        $('#popupMode').value = display.popupMode;
        $('#settingsError').textContent = '';
        dialog.showModal();
        dialog.scrollTop = 0;
    };
    $('#cancelSettings').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        const changes = {
            dark: $('#theme').value === 'dark',
            compact: $('#density').value === 'compact',
            fontSize: $('#fontSize').valueAsNumber,
            popupMode: $('#popupMode').value,
            openMode: $('#openMode').value,
            hoverDelay: $('#hoverDelay').valueAsNumber,
        };
        for (const field of widths) changes[field.id] = Number(field.value);
        for (const field of toggles) changes[field.id] = field.checked;
        try {
            if (!changes.rememberFolder) Object.assign(changes, { lastFolderId: null, browseState: null });
            await chrome.storage.local.set(changes);
        } catch {
            $('#settingsError').textContent = '设置未保存，请重试';
            return;
        }
        Object.assign(display, changes);
        apply(display);
        dialog.close();
        reflow(display);
    };
    // 主题和密度与其他显示设置共用保存事件。
    return display;
}
