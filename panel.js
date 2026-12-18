import { $, button, favicon, icon, notify, place, preferences, prepareIcons } from './view.js';
import { initialFolder, nativePageSize, panelSize, rowHeight } from './layout.js';

const grid = $('#grid');
const search = $('#query');
const menu = $('#menu');
const dialog = $('dialog');
const embedded = window !== window.top;
const native = !embedded && location.hash.startsWith('#native-');
const viewport = $('#viewport');
const nodes = new Map();
const flies = [];
let roots = [];
let current;
let drag;
let hoverTimer;
let editing;
let busy = false;
let display;
let pageEntries = [];
let pageStart = 0;

async function request(op, fields = {}) {
    const reply = await chrome.runtime.sendMessage({ op, ...fields });
    if (reply.error) throw Error(reply.error);
    return reply.data;
}

function dismiss() {
    if (embedded) parent.postMessage('qm:close', '*');
    else window.close();
}

function report(error) {
    notify(error.message || '操作失败，请重新打开面板');
}

function visit(item, path) {
    item.path = path;
    nodes.set(item.id, item);
    item.children?.forEach(child => visit(child, [...path, item]));
}

async function reload() {
    roots = await request('tree');
    nodes.clear();
    roots.forEach(root => visit(root, []));
    current = nodes.get(current?.id) || initialFolder(roots);
    render();
}

function navigate(item) {
    current = item;
    search.value = '';
    render();
}

function layoutNative(row, columnWidth) {
    // 以弹出面板实际分配的内容区为准，扣除列表内边距。
    const width = Math.max(1, viewport.clientWidth - 20);
    const height = viewport.clientHeight;
    const size = nativePageSize(pageEntries.length, width, height, row, columnWidth);
    grid.style.setProperty('--page-rows', size.rows);
    const { capacity } = size;
    const pages = Math.ceil(pageEntries.length / capacity);
    const page = Math.floor(pageStart / capacity);
    pageStart = page * capacity;
    $('#pager').hidden = pages <= 1;
    $('#pageNumber').textContent = (page + 1) + ' / ' + pages;
    $('#previousPage').disabled = page === 0;
    $('#nextPage').disabled = page + 1 >= pages;
    $('#previousPage').onclick = () => { pageStart -= capacity; layout(); };
    $('#nextPage').onclick = () => { pageStart += capacity; layout(); };
    grid.replaceChildren($('nav'), ...pageEntries.slice(pageStart, pageStart + capacity));
    return size;
}

function layout() {
    closeFlies();
    const root = document.documentElement;
    const { fontSize } = display;
    const columnWidth = embedded ? display.columnWidth
        : native ? display.nativeColumnWidth : display.windowColumnWidth;
    const row = rowHeight(root.classList.contains('compact'), fontSize);
    root.style.setProperty('--bookmark-font', fontSize + 'px');
    const inset = embedded ? 16 : 0;
    const fixedHeader = embedded ? 0 : $('header').offsetHeight;
    const size = native ? layoutNative(row, columnWidth)
        : panelSize(grid.childElementCount - 1, innerWidth - inset, innerHeight - inset,
            row, fixedHeader, columnWidth);
    root.classList.toggle('icons-only', size.column < 80);
    root.classList.toggle('narrow', size.column < 160);
    root.style.setProperty('--folder-width', (columnWidth || 270) + 'px');
    root.style.setProperty('--row', row + 'px');
    root.style.setProperty('--fly-rows', Math.max(1, Math.floor((innerHeight - 48) / row)));
    const main = $('main');
    main.style.width = embedded ? size.width + 'px' : '100%';
    main.style.height = embedded ? size.height + 'px' : '100%';
    grid.style.setProperty('--column', size.column + 'px');
    grid.style.setProperty('--list-height', size.tallest + 'px');
}

function closeFlies(level = 0) {
    clearTimeout(hoverTimer);
    for (const { panel, anchor } of flies.splice(level)) {
        panel.remove();
        anchor.classList.remove('active');
    }
}

function flyout(item, anchor, level) {
    closeFlies(level);
    const panel = document.createElement('div');
    panel.className = 'fly';
    panel.onmouseenter = () => clearTimeout(hoverTimer);
    panel.onscroll = () => closeFlies(level + 1);
    panel.append(...item.children.map(child => rowFor(child, level + 1)));
    if (native) {
        // 限制子菜单列数，超长目录可直接用滚轮向下浏览。
        const columns = Math.max(1, Math.floor((innerWidth - 28) / (display.nativeColumnWidth || 270)));
        panel.style.setProperty('--min-rows', Math.ceil(item.children.length / columns));
    }
    if (!item.children.length) panel.append(button('打开空文件夹', () => navigate(item)));
    document.body.append(panel);
    anchor.classList.add('active');
    const rect = anchor.getBoundingClientRect();
    place(panel, rect.right - 3, rect.top - 6, rect.left + 3);
    flies.push({ panel, anchor });
}

async function openItem(item, newTab = false) {
    try {
        await request('open', { id: item.id, newTab });
        dismiss();
    } catch (error) { report(error); }
}

function rowFor(item, level = 0) {
    const folder = !!item.children;
    const row = button('', event => {
        if (folder) navigate(item);
        else openItem(item, event.ctrlKey || event.metaKey);
    }, 'item');
    const name = document.createElement('span');
    name.textContent = item.title || item.url || '未命名';
    row.setAttribute('aria-label', name.textContent);
    row.title = [...item.path.map(p => p.title), name.textContent].join(' / ') + (item.url ? '\n' + item.url : '');
    row.append(folder ? icon('folder') : favicon(item), name);
    if (folder) row.append(icon('next'));
    row.onmouseenter = () => {
        if (!menu.hidden || drag) return;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
            if (folder) flyout(item, row, level);
            else closeFlies(level);
        }, 220);
    };
    row.onmouseleave = () => clearTimeout(hoverTimer);
    row.oncontextmenu = event => showMenu(event, item);
    row.onauxclick = event => {
        if (event.button === 1 && !folder) openItem(item, true);
    };
    bindDrag(row, item, level);
    return row;
}

function render() {
    closeFlies();
    menu.hidden = true;
    const nav = $('nav');
    const term = search.value.trim().toLowerCase();
    let items = current.children;
    if (term) {
        items = [...nodes.values()].filter(item => item.path.length &&
            [item.title, item.url, ...item.path.map(parent => parent.title)]
                .some(value => value?.toLowerCase().includes(term)));
        const back = button('‹ 返回 ' + current.title, () => navigate(current));
        back.title = '返回 ' + current.title;
        nav.replaceChildren(back, '搜索结果');
    } else if (current.path.length) {
        const back = button('‹ 上一级', () => navigate(current.path.at(-1)));
        back.title = '返回上一级';
        nav.replaceChildren(back, current.title);
    } else {
        nav.replaceChildren(...roots.map(root => button(root.title, () => navigate(root),
            root === (current.path[0] || current) ? 'current' : '')));
        const picker = document.createElement('select');
        picker.setAttribute('aria-label', '切换书签目录');
        picker.title = current.title;
        for (const folder of roots) picker.add(new Option(folder.title, folder.id));
        picker.value = current.id;
        picker.onchange = () => navigate(nodes.get(picker.value));
        nav.append(picker);
    }
    const entries = items.map(item => rowFor(item));
    if (!entries.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = term ? '没有匹配的书签' : '文件夹为空，点击「+」收藏网页';
        entries.push(empty);
    }
    $('#count').textContent = items.length + ' 项';
    if (native) {
        pageEntries = entries;
        pageStart = 0;
    } else {
        grid.replaceChildren(nav, ...entries);
        viewport.scrollLeft = 0;
    }
    layout();
    nav.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function change(op, fields, text, undo) {
    if (busy) return;
    busy = true;
    try {
        const result = await request(op, fields);
        dialog.close();
        await reload();
        notify(text, undo && (() => undo(result)));
    } catch (error) {
        if (dialog.open) $('#problem').textContent = error.message;
        else report(error);
    } finally { busy = false; }
}

function move(item, parentId, index) {
    if (item.parentId === parentId && (index === item.index || index === item.index + 1)) return;
    const original = item.index;
    const same = parentId === item.parentId;
    // Chrome 在移除源节点之前计算插入点，撤销向上移动时需越过源节点。
    const restoreIndex = same && index < original ? original + 1 : original;
    return change('move', { id: item.id, parentId, index }, '已移动', () =>
        change('move', { id: item.id, parentId: item.parentId, index: restoreIndex }, '已恢复位置'));
}

function bindDrag(row, item, level) {
    if (search.value.trim()) return;
    row.draggable = !!item.url;
    row.ondragstart = event => {
        drag = item;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-quietmarks', 'move');
    };
    const reset = () => {
        row.classList.remove('before', 'after', 'inside');
        clearTimeout(hoverTimer);
    };
    row.ondragleave = event => { if (!row.contains(event.relatedTarget)) reset(); };
    row.ondragover = event => {
        if (!drag || drag === item) return;
        event.preventDefault();
        const mode = item.children ? 'inside' :
            event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2 ? 'before' : 'after';
        if (row.classList.contains(mode)) return;
        reset();
        row.classList.add(mode);
        if (item.children) hoverTimer = setTimeout(() => flyout(item, row, level), 500);
    };
    row.ondrop = event => {
        event.preventDefault();
        if (!drag || drag === item) return;
        if (item.children) move(drag, item.id, item.children.length);
        else move(drag, item.parentId, item.index + Number(row.classList.contains('after')));
        reset();
        drag = null;
    };
    row.ondragend = () => {
        drag = null;
        clearTimeout(hoverTimer);
        document.querySelectorAll('.inside,.before,.after').forEach(node => node.classList.remove('inside', 'before', 'after'));
    };
}

function showMenu(event, item) {
    event.preventDefault();
    clearTimeout(hoverTimer);
    const action = (text, fn, style) => button(text, () => {
        menu.hidden = true;
        fn();
    }, style);
    menu.replaceChildren();
    if (item.url) {
        menu.append(action('在新标签页打开', () => openItem(item, true)),
            action('复制网址', () => navigator.clipboard.writeText(item.url)
                .then(() => notify('网址已复制')).catch(() => edit('edit', item))),
            action('编辑 / 移动', () => edit('edit', item)));
        if (/^https?:/i.test(item.url)) menu.append(action('删除书签', () =>
            change('remove', { id: item.id }, '已删除书签', saved =>
                change('add', { title: saved.title, url: saved.url, parentId: saved.parentId, index: saved.index }, '已恢复书签')), 'danger'));
    } else {
        menu.append(action('打开文件夹', () => navigate(item)), action('重命名', () => edit('rename', item)));
    }
    menu.append(action('定位到所在文件夹', () => navigate(nodes.get(item.parentId))));
    menu.hidden = false;
    place(menu, event.clientX, event.clientY);
}

function edit(mode, item = {}) {
    closeFlies();
    editing = { mode, item };
    const folder = mode === 'folder' || mode === 'rename';
    $('h2').textContent = { folder:'新建文件夹', rename:'重命名', add:'收藏网页', edit:'编辑书签' }[mode];
    $('#problem').textContent = '';
    $('#name').value = item.title || '';
    const address = $('#address');
    address.value = item.url || '';
    address.disabled = address.parentElement.hidden = folder;
    const select = $('#destination');
    select.parentElement.hidden = mode === 'rename';
    select.replaceChildren();
    for (const dir of nodes.values()) {
        if (dir.children) select.add(new Option([...dir.path, dir].map(p => p.title).join(' / '), dir.id));
    }
    select.value = item.parentId || current.id;
    dialog.showModal();
    $('#name').select();
}

async function save(event) {
    event.preventDefault();
    const { mode, item } = editing;
    const title = $('#name').value.trim();
    const parentId = $('#destination').value;
    const url = $('#address').value.trim();
    if (!title) {
        $('#problem').textContent = '请填写名称';
        return;
    }
    if (mode === 'folder') return change('folder', { title, parentId }, '文件夹已创建');
    if (mode === 'rename') return change('edit', { id: item.id, title }, '已重命名');
    if (mode === 'add') return change('add', { title, parentId, url }, '已收藏');
    if (item.title !== title || item.url !== url) {
        await change('edit', { id: item.id, title, url }, '已保存');
        if (dialog.open) return;
    }
    if (item.parentId !== parentId) move(item, parentId, nodes.get(parentId).children.length);
    else dialog.close();
}

function keyboard(event) {
    if ($('dialog[open]')) return;
    if (!$('#pager').hidden && (event.key === 'PageUp' || event.key === 'PageDown')) {
        event.preventDefault();
        $(event.key === 'PageUp' ? '#previousPage' : '#nextPage').click();
        return;
    }
    if (event.key === 'Escape') {
        if (!menu.hidden) menu.hidden = true;
        else if (flies.length) closeFlies(flies.length - 1);
        else if (search.value) navigate(current);
        else dismiss();
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        search.select();
    }
    if (event.target === search && event.key === 'Enter' && !event.isComposing) grid.querySelector('.item')?.click();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const first = grid.querySelector('.item');
        const next = event.key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling';
        if (event.target === search || event.target.classList.contains('item')) {
            event.preventDefault();
            const adjacent = event.target === search ? first : event.target[next];
            (adjacent?.classList.contains('item') ? adjacent : search).focus();
        }
    }
}

async function positionPopup(target) {
    const popup = await chrome.windows.getCurrent();
    const frame = { width: popup.width - innerWidth, height: popup.height - innerHeight };
    if (frame.width >= 0 && frame.width <= 80 && frame.height >= 0 && frame.height <= 160) {
        await chrome.storage.session.set({ popupFrame: frame });
    }
    // 保留来源窗口的右上角锚点。跨屏时只使用当前显示器的可用工作区。
    const leftEdge = screen.availLeft + 8;
    const topEdge = screen.availTop + 8;
    const rightEdge = leftEdge + screen.availWidth - 16;
    const bottomEdge = topEdge + screen.availHeight - 16;
    const width = Math.min(target.width, rightEdge - leftEdge);
    const left = Math.max(leftEdge, Math.min(target.left + target.width, rightEdge) - width);
    const top = Math.max(topEdge, Math.min(target.top, bottomEdge - 180));
    const height = Math.min(target.height, bottomEdge - top);
    const desired = { left, top, width, height };
    if (Object.entries(desired).some(([key, value]) => Math.abs(popup[key] - value) >= 2)) {
        await chrome.windows.update(popup.id, desired);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
}

async function start(ticket) {
    const { documentId, bounds } = await request('claim', { ticket });
    // 切换到另一份已授权的面板时，旧面板自行关闭。单纯切换来源标签页保留搜索内容。
    chrome.storage.session.onChanged.addListener(({ activePanel }) => {
        if (activePanel?.oldValue?.documentId === documentId &&
            activePanel.newValue?.documentId !== documentId) dismiss();
    });
    document.body.classList.toggle('popup', !embedded);
    if (!embedded && bounds) await positionPopup(bounds);
    document.querySelectorAll('[data-icon]').forEach(node => node.append(icon(node.dataset.icon)));
    $('#close').onclick = dismiss;
    $('#add').onclick = async () => edit('add', await request('current').catch(() => ({})));
    $('#newFolder').onclick = () => edit('folder');
    $('#cancel').onclick = () => dialog.close();
    $('form').onsubmit = save;
    search.oninput = render;
    viewport.onscroll = () => closeFlies();
    document.onkeydown = keyboard;
    document.onpointerdown = event => {
        if (!menu.contains(event.target)) menu.hidden = true;
        if (!event.target.closest('.fly,.item,#menu')) closeFlies();
        if (event.target === document.body && !dialog.open) dismiss();
    };
    const main = $('main');
    display = await preferences(settings => {
        display = settings;
        layout();
    });
    main.style.visibility = 'hidden';
    main.hidden = false;
    await reload();
    window.onresize = layout;
    await prepareIcons(grid);
    main.style.removeProperty('visibility');
    if (embedded) parent.postMessage('qm:ready', '*');
    search.focus({ preventScroll: true });
}

if (embedded) {
    window.addEventListener('message', function receive(event) {
        if (event.source !== parent || !event.data?.quietMarksTicket) return;
        window.removeEventListener('message', receive);
        start(event.data.quietMarksTicket).catch(report);
    });
} else if (location.hash) {
    if (native) document.documentElement.classList.add('native');
    const ticket = location.hash.slice(native ? '#native-'.length : 1);
    history.replaceState(null, '', location.pathname);
    start(ticket).catch(report);
}
