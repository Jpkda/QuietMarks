'use strict';

import { initialFolder, panelSize, rowHeight } from './layout.js';

const panelURL = chrome.runtime.getURL('panel.html');
const tickets = new Map();
let opening = false;
const session = chrome.storage.session;
const viewportKey = windowId => 'viewport:' + windowId;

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
    frame.allow = 'clipboard-write; clipboard-read';
    // 保持 iframe 参与渲染，避免浏览器暂停首屏图标解码。
    frame.style.cssText = 'display:block;border:0;width:100%;height:100%;color-scheme:normal;opacity:0;';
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
                frame.style.opacity = '1';
                frame.focus({ preventScroll: true });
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
        // 顶层容器不受网页根元素的 transform 和滚动偏移影响。
        host.popover = 'manual';
        document.documentElement.append(host);
        host.showPopover();
    });
}

function viewportInsets(source, tab) {
    const border = Math.round(Math.max(0, Math.min(8, (source.width - tab.width) / 2)));
    return { border, top: source.height - tab.height - border };
}

async function rememberViewport(tab) {
    const source = await chrome.windows.get(tab.windowId);
    const { top, border } = viewportInsets(source, tab);
    if (source.state === 'fullscreen' || !(top >= 48 && top <= 240)) return;
    await session.set({ [viewportKey(source.id)]: {
        width: source.width, height: source.height, top, border,
    } });
}

function findFolder(roots, id) {
    for (const folder of roots) {
        if (!folder.children) continue;
        if (folder.id === id) return folder;
        const found = findFolder(folder.children, id);
        if (found) return found;
    }
}

async function popupBounds(tab) {
    const key = viewportKey(tab.windowId);
    const [source, tree, settings, saved] = await Promise.all([
        chrome.windows.get(tab.windowId), chrome.bookmarks.getTree(),
        chrome.storage.local.get({
            compact: true, columnWidth: 0, windowColumnWidth: null, fontSize: 14,
            rememberFolder: true, lastFolderId: null, browseState: null,
        }),
        session.get([key, 'popupFrame']),
    ]);
    const roots = tree[0].children;
    const remember = settings.rememberFolder && !tab.incognito;
    const state = remember && settings.browseState;
    const folder = (remember && settings.lastFolderId && findFolder(roots, settings.lastFolderId)) || initialFolder(roots);
    const count = state?.query && state.folderId === folder?.id ? state.count : folder?.children.length;
    const prior = saved[key];
    const calibrated = prior && prior.width === source.width && prior.height === source.height;
    const measured = viewportInsets(source, tab);
    const fullscreen = source.state === 'fullscreen';
    // 内置页有时会把工具栏算进标签页高度。窗口尺寸改变后不沿用旧的边距。
    const border = fullscreen ? 0 : (calibrated ? prior.border : (measured.border || 8));
    const reported = source.height - tab.height - border;
    const toolbar = reported >= 72 && reported <= 240 ? reported : 104;
    const inset = fullscreen ? 0 : (calibrated ? prior.top : toolbar);
    const right = source.left + source.width - border - 8;
    const top = source.top + inset + 8;
    const width = source.width - 2 * (border + 8);
    const height = source.top + source.height - border - 8 - top;
    const frame = saved.popupFrame || { width: 16, height: 39 };
    const column = settings.windowColumnWidth ?? settings.columnWidth;
    const size = panelSize(count ?? 0, width - frame.width, height - frame.height,
        rowHeight(settings.compact, settings.fontSize), 0, column);
    const outerWidth = Math.min(width, size.width + frame.width);
    return {
        left: right - outerWidth, top, width: outerWidth,
        height: Math.min(height, Math.max(180, size.height + frame.height)),
    };
}

async function openPopup(tab, key) {
    const options = { type: 'popup', url: panelURL + '#' + key, focused: true };
    const bounds = await popupBounds(tab);
    const ticket = tickets.get(key);
    ticket.bounds = bounds;
    let popup;
    try {
        popup = await chrome.windows.create({ ...options, ...bounds });
    } catch (error) {
        // 跨屏窗口可能让右上角落到可用桌面之外，改由浏览器选择位置。
        if (!/bounds|visible screen/i.test(error.message)) throw error;
        popup = await chrome.windows.create({ ...options, width: bounds.width, height: bounds.height });
    }
    ticket.windowId = popup.id;
}

async function focusPopup(tab) {
    const { activePanel } = await session.get('activePanel');
    if (!activePanel || activePanel.embedded) return false;
    // 后台可能已重启，必须按已授权的文档核实窗口，不能只依赖旧窗口号。
    const [live] = await chrome.runtime.getContexts({ documentIds: [activePanel.documentId] });
    if (!live || live.frameId !== 0 || live.tabId !== activePanel.tabId) return false;
    const popup = await chrome.windows.get(live.windowId).catch(() => null);
    if (popup?.type !== 'popup') return false;
    if (tab.id !== activePanel.tabId && tab.id !== activePanel.source) {
        await session.set({ activePanel: { ...activePanel, source: tab.id } });
    }
    const update = { focused: true };
    if (popup.state === 'minimized') update.state = 'normal';
    await chrome.windows.update(popup.id, update);
    return true;
}

async function openNative(tab) {
    if (!chrome.action.openPopup) return false;
    const ticket = crypto.randomUUID();
    const tabId = tab.id;
    tickets.set(ticket, { source: tabId, native: true, embedded: false });
    try {
        // 仅在当前标签页临时绑定，避免后续点击绕过普通网页的浮层逻辑。
        await chrome.action.setPopup({ tabId, popup: 'panel.html#native-' + ticket });
        await chrome.action.openPopup({ windowId: tab.windowId });
        setTimeout(() => tickets.delete(ticket), 2500);
        return true;
    } catch {
        tickets.delete(ticket);
        return false;
    } finally {
        await chrome.action.setPopup({ tabId, popup: '' }).catch(() => {});
    }
}

async function showPanel(tab) {
    // 创建窗口返回时面板可能还未领取凭据。这段间隔也要拦截跨标签页连点。
    if (!tab?.id || opening || tickets.size) return;
    opening = true;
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
        const { popupMode } = await chrome.storage.local.get({ popupMode: 'window' });
        if (popupMode === 'native' && await openNative(tab)) return;
        if (await focusPopup(tab)) return;
        const key = crypto.randomUUID();
        tickets.set(key, { source: tab.id, embedded: false });
        setTimeout(() => tickets.delete(key), 15000);
        try {
            await openPopup(tab, key);
        } catch (error) {
            tickets.delete(key);
            throw error;
        }
    } finally {
        tickets.delete(ticket);
        opening = false;
    }
}

chrome.action.onClicked.addListener(showPanel);
chrome.windows.onRemoved.addListener(id => {
    session.remove(viewportKey(id));
    for (const [key, ticket] of tickets) {
        if (ticket.windowId === id) tickets.delete(key);
    }
});

function webAddress(value) {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) throw Error('仅支持打开和保存 HTTP 或 HTTPS 网址');
    return url.href;
}

async function handle(message, sender) {
    const tabId = sender.tab?.id ?? null;
    if (sender.id !== chrome.runtime.id ||
        sender.url?.split('#')[0] !== panelURL || sender.origin !== new URL(panelURL).origin) {
        throw Error('来源无效');
    }
    let documentId = sender.documentId;
    if (tabId === null) {
        // 原生面板消息可能省略文档 ID，只接受浏览器确认的唯一同源弹出文档。
        const popups = await chrome.runtime.getContexts({ contextTypes: ['POPUP'] });
        if (popups.length !== 1 || popups[0].documentUrl?.split('#')[0] !== panelURL ||
            (documentId && documentId !== popups[0].documentId)) throw Error('弹出面板身份无效');
        documentId = popups[0].documentId;
    }
    if (!documentId) throw Error('缺少文档标识');
    if (message.op === 'claim') {
        const grant = tickets.get(message.ticket);
        if (!grant || grant.claimed) throw Error('请点击扩展图标打开');
        grant.claimed = true;
        try {
            if (grant.native) {
                if (tabId !== null) throw Error('弹出面板身份无效');
            } else if (!tabId || grant.embedded !== (sender.frameId !== 0) ||
                (grant.embedded && tabId !== grant.source)) {
                throw Error('请点击扩展图标打开');
            }
            await session.set({ activePanel: { tabId, documentId, source: grant.source, embedded: grant.embedded } });
        } finally {
            tickets.delete(message.ticket);
        }
        if (grant.native) return { documentId };
        if (grant.embedded) {
            rememberViewport(sender.tab).catch(() => {});
            return { documentId };
        }
        // 只重置扩展弹窗本身的缩放，不修改来源标签页。
        if (await chrome.tabs.getZoom(tabId) !== 1) await chrome.tabs.setZoom(tabId, 1);
        return { documentId, bounds: grant.bounds };
    }

    // 只授权本次打开的文档，同一标签页中新嵌入的面板也不能复用。
    const { activePanel: grant } = await session.get('activePanel');
    if (grant?.tabId !== tabId || grant.documentId !== documentId) throw Error('面板授权已失效，请重新打开');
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
            if (message.target === 'window') {
                await chrome.windows.create({ url: address });
            } else if (message.target === 'foreground' || message.target === 'background') {
                const source = await chrome.tabs.get(grant.source);
                await chrome.tabs.create({
                    url: address, windowId: source.windowId, active: message.target === 'foreground',
                });
            } else {
                await chrome.tabs.update(grant.source, { url: address });
            }
            return;
        }
        case 'add':
            return bookmarks.create({ parentId, title, url: webAddress(url), index });
        case 'folder':
            return bookmarks.create({ parentId, title });
        case 'edit': {
            const [item] = await bookmarks.get(id);
            if (item.title !== message.expectedTitle || item.url !== message.expectedUrl ||
                item.parentId !== message.expectedParentId) {
                throw Error('此项已被其他窗口修改，请取消后重新打开编辑');
            }
            return bookmarks.update(id, url === undefined ? { title } : { title, url: webAddress(url) });
        }
        case 'move': {
            const [item] = await bookmarks.get(id);
            if (!item.parentId || item.parentId === '0' || item.folderType || item.unmodifiable) {
                throw Error('无法移动根目录或受管理的书签');
            }
            if ((message.expectedUrl !== undefined && item.url !== message.expectedUrl) ||
                (message.expectedParentId !== undefined && item.parentId !== message.expectedParentId)) {
                throw Error('书签已发生变化，请重新选择');
            }
            let [target] = await bookmarks.get(parentId);
            if (!target.parentId || target.url || target.unmodifiable || target.folderType === 'managed') {
                throw Error('无法移入此目录');
            }
            // 拖动期间其他窗口可能调整目录结构，按最新的父链复核。
            if (!item.url) {
                while (target.parentId) {
                    if (target.id === item.id) throw Error('不能移入自身或下级目录');
                    if (target.parentId === '0') break;
                    [target] = await bookmarks.get(target.parentId);
                }
            }
            return bookmarks.move(id, { parentId, index });
        }
        case 'remove': {
            const [item] = await bookmarks.get(id);
            if (!item.url) throw Error('不支持删除文件夹');
            if (message.expectedUrl !== undefined &&
                (item.url !== message.expectedUrl || item.parentId !== parentId ||
                 (message.expectedTitle !== undefined && item.title !== message.expectedTitle))) {
                throw Error('书签已变更，请重新选择');
            }
            if (message.duplicates) {
                const copies = await bookmarks.search({ url: item.url });
                if (!copies.some(other => other.id !== id && other.url === item.url)) {
                    throw Error('此网址只剩一个书签，已保留');
                }
            }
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
