const paths = {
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

function iconPixels(img) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 16, 16);
    return canvas.toDataURL();
}

function iconURL(address) {
    const url = new URL(chrome.runtime.getURL('/_favicon/'));
    url.searchParams.set('pageUrl', address);
    url.searchParams.set('size', '32');
    return url.href;
}

let placeholder;
const pendingIcons = new WeakMap();

export async function prepareIcons(grid) {
    const pending = [];
    for (const img of grid.querySelectorAll('img')) {
        if (img.getBoundingClientRect().left >= innerWidth) break;
        img.loading = 'eager';
        pending.push(pendingIcons.get(img));
    }
    // 仅等首屏，个别图标迟到时保留空位，不阻塞用户操作。
    await Promise.race([Promise.all(pending), new Promise(resolve => setTimeout(resolve, 120))]);
}

export function favicon(item) {
    const fallback = document.createElement('b');
    fallback.className = 'letter';
    fallback.textContent = Array.from(item.title || item.url)[0]?.toUpperCase();
    if (!/^https?:/i.test(item.url)) return fallback;
    const img = new Image(18, 18);
    img.alt = '';
    img.loading = 'lazy';
    img.style.visibility = 'hidden';
    // Chrome 在没有缓存时也可能成功返回通用图标。仅查询扩展内部接口。
    if (!placeholder) {
        const probe = new Image();
        probe.src = iconURL('https://quietmarks.invalid/');
        placeholder = probe.decode().then(() => iconPixels(probe)).catch(() => null);
    }
    pendingIcons.set(img, new Promise(resolve => {
        img.onerror = () => {
            img.replaceWith(fallback);
            resolve();
        };
        img.onload = async () => {
            const pixels = await placeholder;
            try {
                if (pixels && iconPixels(img) === pixels) img.replaceWith(fallback);
                else img.style.removeProperty('visibility');
            } catch {
                img.replaceWith(fallback);
            }
            resolve();
        };
    }));
    img.src = iconURL(item.url);
    return img;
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
    function apply(settings) {
        for (const [name, enabled] of Object.entries(settings)) root.classList.toggle(name, enabled);
        const label = root.classList.contains('compact') ? '切换到标准排列' : '切换到紧凑排列';
        $('#density').title = label;
        $('#density').setAttribute('aria-label', label);
        $('#density span').textContent = label;
    }
    const { compact, dark, ...display } = await chrome.storage.local.get({
        compact: true, dark: matchMedia('(prefers-color-scheme: dark)').matches,
        columnWidth: 0, windowColumnWidth: null, nativeColumnWidth: null, fontSize: 14, popupMode: 'window',
    });
    // 旧版只有一个列宽。未设置时继承旧值，显式保存的 0 表示独立使用自动适配。
    display.windowColumnWidth ??= display.columnWidth;
    display.nativeColumnWidth ??= display.columnWidth;
    apply({ compact, dark });
    const dialog = $('#settingsDialog');
    const widths = dialog.querySelectorAll('.widths input');
    for (const field of widths) {
        field.nextElementSibling.onclick = () => {
            field.value = '';
            field.focus();
        };
    }
    $('#settingsButton').onclick = () => {
        for (const field of widths) field.value = display[field.id] || '';
        $('#fontSize').value = display.fontSize;
        $('#popupMode').value = display.popupMode;
        $('#settingsError').textContent = '';
        dialog.showModal();
    };
    $('#cancelSettings').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        const changes = {
            fontSize: $('#fontSize').valueAsNumber,
            popupMode: $('#popupMode').value,
        };
        for (const field of widths) changes[field.id] = Number(field.value);
        try {
            await chrome.storage.local.set(changes);
        } catch {
            $('#settingsError').textContent = '设置未保存，请重试';
            return;
        }
        Object.assign(display, changes);
        dialog.close();
        reflow(display);
    };
    for (const [id, name] of [['theme', 'dark'], ['density', 'compact']]) {
        $('#' + id).onclick = () => {
            const settings = { [name]: !root.classList.contains(name) };
            apply(settings);
            reflow(display);
            chrome.storage.local.set(settings);
        };
    }
    return display;
}
