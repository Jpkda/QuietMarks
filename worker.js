'use strict';

import { initialFolder, panelSize, rowHeight } from './layout.js';

const panelURL = chrome.runtime.getURL('panel.html');
const tickets = new Map();
const opening = new Set();
const session = chrome.storage.session;
const grantKey = tabId => 'panel:' + tabId;

// 本函数在网页的隔离环境执行，只管理容器。凭据只投递给指定的扩展来源。
async function mountPanel(url, ticket) {
    if (globalThis.quietMarksClose) {
        globalThis.quietMarksClose();
        return 'closed';
    }
    const host = document.createElement('div');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const frame = document.createElement('iframe');
    frame.title = '静屿书签';
    frame.allow = 'clipboard-write';
    frame.style.cssText = 'display:block;border:0;width:100%;height:100%;color-scheme:normal;';
    const origin = new URL(url).origin;
    return new Promise(resolve => {
        const timer = setTimeout(() => close('fallback'), 3200);
        function close(result = 'closed') {
            clearTimeout(timer);
            window.removeEventListener('message', receive);
            host.remove();
            delete globalThis.quietMarksClose;
            resolve(result);
        }
        function receive(event) {
            if (event.origin !== origin || event.source !== frame.contentWindow) return;
            if (event.data === 'qm:ready') {
                clearTimeout(timer);
                frame.focus();
                resolve('ready');
            }
            if (event.data === 'qm:close') close();
        }
        globalThis.quietMarksClose = close;
        window.addEventListener('message', receive);
        frame.addEventListener('load', () => {
            frame.contentWindow?.postMessage({ quietMarksTicket: ticket }, origin);
        }, { once: true });
        frame.src = url;
        shadow.append(frame);
        document.documentElement.append(host);
    });
}

async function popupBounds(tab) {
    const [source, tree, settings] = await Promise.all([
        chrome.windows.get(tab.windowId), chrome.bookmarks.getTree(),
        chrome.storage.local.get({ compact: true, columnWidth: 0 }),
    ]);
    const folder = initialFolder(tree[0].children);
    const width = tab.width || source.width - 16;
    const height = tab.height || source.height - 104;
    const size = panelSize(folder?.children.length || 0, width - 16, height - 16,
        rowHeight(settings.compact), 0, settings.columnWidth);
    // 独立窗口的尺寸包含系统标题栏和边框。
    const outerWidth = Math.min(source.width, size.width + 16);
    const outerHeight = Math.min(height, size.height + 39);
    return {
        width: outerWidth, height: outerHeight,
        left: source.left + source.width - outerWidth - 8,
        top: source.top + Math.max(0, source.height - height),
    };
}

async function openPopup(tab, key) {
    const options = { type: 'popup', url: panelURL + '#' + key, focused: true };
    const bounds = await popupBounds(tab);
    try {
        await chrome.windows.create({ ...options, ...bounds });
    } catch (error) {
        // 跨屏窗口可能让右上角落到可用桌面之外，改由浏览器选择位置。
        if (!/bounds|visible screen/i.test(error.message)) throw error;
        await chrome.windows.create({ ...options, width: bounds.width, height: bounds.height });
    }
}

async function showPanel(tab) {
    if (!tab?.id || opening.has(tab.id)) return;
    opening.add(tab.id);
    const ticket = crypto.randomUUID();
    try {
        if (/^https?:/.test(tab.url || '')) {
            tickets.set(ticket, { source: tab.id, embedded: true });
            const result = await chrome.scripting.executeScript({
                target: { tabId: tab.id }, func: mountPanel, args: [panelURL, ticket],
            }).catch(() => []);
            tickets.delete(ticket);
            if (['closed', 'ready'].includes(result[0]?.result)) return;
        }
        const key = crypto.randomUUID();
        tickets.set(key, { source: tab.id, embedded: false });
        setTimeout(() => tickets.delete(key), 15000);
        await openPopup(tab, key);
    } finally {
        tickets.delete(ticket);
        opening.delete(tab.id);
    }
}

chrome.action.onClicked.addListener(showPanel);
chrome.tabs.onRemoved.addListener(id => session.remove(grantKey(id)));

function webAddress(value) {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) throw Error('仅支持打开和保存 HTTP 或 HTTPS 网址');
    return url.href;
}

async function handle(message, sender) {
    const tabId = sender.tab?.id;
    if (sender.id !== chrome.runtime.id || !tabId || !sender.documentId ||
        sender.url?.split('#')[0] !== panelURL || sender.origin !== new URL(panelURL).origin) {
        throw Error('来源无效');
    }
    const key = grantKey(tabId);
    if (message.op === 'claim') {
        const grant = tickets.get(message.ticket);
        if (!grant || grant.embedded !== (sender.frameId !== 0) ||
            (grant.embedded && tabId !== grant.source)) throw Error('请点击扩展图标打开');
        tickets.delete(message.ticket);
        await session.set({ [key]: { documentId: sender.documentId, source: grant.source } });
        return;
    }

    // 只授权本次打开的文档，同一标签页中新嵌入的面板也不能复用。
    const grant = (await session.get(key))[key];
    if (grant?.documentId !== sender.documentId) throw Error('面板授权已失效，请重新打开');
    const bookmarks = chrome.bookmarks;
    const { id, title, url, parentId, index } = message;
    switch (message.op) {
        case 'tree':
            return (await bookmarks.getTree())[0].children;
        case 'current': {
            const tab = await chrome.tabs.get(grant.source);
            return { title: tab.title, url: webAddress(tab.url) };
        }
        case 'open': {
            const [item] = await bookmarks.get(id);
            const address = webAddress(item.url);
            if (message.newTab) {
                const source = await chrome.tabs.get(grant.source);
                await chrome.tabs.create({ url: address, windowId: source.windowId });
            } else {
                await chrome.tabs.update(grant.source, { url: address });
            }
            return;
        }
        case 'add':
            return bookmarks.create({ parentId, title, url: webAddress(url), index });
        case 'folder':
            return bookmarks.create({ parentId, title });
        case 'edit':
            return bookmarks.update(id, url === undefined ? { title } : { title, url: webAddress(url) });
        case 'move':
            return bookmarks.move(id, { parentId, index });
        case 'remove': {
            const [item] = await bookmarks.get(id);
            if (!item.url) throw Error('不支持删除文件夹');
            await bookmarks.remove(id);
            return item;
        }
        default:
            throw Error('不支持的操作');
    }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    handle(message, sender).then(
        data => respond({ data }),
        error => respond({ error: error.message }),
    );
    return true;
});
