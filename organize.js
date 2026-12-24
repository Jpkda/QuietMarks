import { $, button } from './view.js';

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function webKey(value) {
    if (!/^https?:/i.test(value)) return null;
    try { return new URL(value).href; }
    catch { return null; }
}

function makeDialog(id, title) {
    const dialog = element('dialog', '', 'organizer');
    dialog.id = id;
    const heading = element('h2', title);
    heading.id = id + 'Title';
    dialog.setAttribute('aria-labelledby', heading.id);
    const list = element('div', '', 'organizer-list');
    const footer = element('div', '', 'buttons');
    footer.append(button('取消', () => dialog.close()));
    dialog.append(heading, list, footer);
    document.body.append(dialog);
    return { dialog, list, footer };
}

function folderPicker(folders) {
    const { dialog, list } = makeDialog('folderPicker', '选择文件夹');
    const search = element('input');
    search.type = 'search';
    search.placeholder = '搜索文件夹名称或路径';
    search.setAttribute('aria-label', search.placeholder);
    list.before(search);
    let recent = [];
    const loaded = chrome.storage.local.get({ recentFolderIds: [] }).then(({ recentFolderIds }) => {
        if (Array.isArray(recentFolderIds)) recent = recentFolderIds.slice(0, 5);
    }).catch(() => {});

    async function remember(parentId) {
        await loaded;
        if (!folders.has(parentId) || recent[0] === parentId) return;
        recent = [parentId, ...recent.filter(id => id !== parentId && folders.has(id))].slice(0, 5);
        await chrome.storage.local.set({ recentFolderIds: recent }).catch(() => {});
    }

    function render(selected) {
        const query = search.value.trim().toLowerCase();
        const results = document.createDocumentFragment();
        const add = id => {
            const row = button(folders.get(id).path, () => dialog.close(id));
            if (id === selected) row.setAttribute('aria-current', 'true');
            results.append(row);
        };
        const pinned = query ? [] : recent.filter(id => folders.has(id));
        if (pinned.length) {
            results.append(element('strong', '最近使用'));
            pinned.forEach(add);
            if (folders.size > pinned.length) results.append(element('strong', '其他文件夹'));
        }
        for (const [id, folder] of folders) {
            if (!pinned.includes(id) && folder.key.includes(query)) add(id);
        }
        if (!results.childElementCount) results.append(element('p', '没有匹配的文件夹'));
        list.replaceChildren(results);
        list.scrollTop = 0;
    }

    search.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Enter') list.querySelector('button')?.click();
        if (event.key === 'ArrowDown') list.querySelector('button')?.focus();
    };
    async function pickFolder(initialParentId) {
        await loaded;
        if (dialog.open) return null;
        search.value = '';
        search.oninput = () => render(initialParentId);
        render(initialParentId);
        dialog.returnValue = '';
        dialog.showModal();
        search.focus();
        await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
        return dialog.returnValue || null;
    }
    return { remember, pickFolder };
}

export function createOrganizer({ nodes, navigate, edit, removeDuplicates }) {
    const folders = new Map();
    const byUrl = new Map();
    const { remember, pickFolder } = folderPicker(folders);
    const destination = $('#destination');
    const editor = destination.closest('dialog');
    const choose = button('', async () => {
        const id = await pickFolder(destination.value);
        if (id && editor.open) selectFolder(id);
    });
    choose.type = 'button';
    choose.id = 'chooseDestination';
    destination.parentElement.hidden = true;
    destination.parentElement.after(choose);

    function reindex() {
        folders.clear();
        byUrl.clear();
        for (const item of nodes.values()) {
            if (item.children) {
                const path = [...item.path, item].map(dir => dir.title || '未命名').join(' / ');
                folders.set(item.id, { path, key: path.toLowerCase() });
            } else {
                const url = webKey(item.url);
                if (!url) continue;
                if (!byUrl.has(url)) byUrl.set(url, []);
                byUrl.get(url).push(item);
            }
        }
    }

    function selectFolder(id) {
        const path = folders.get(id)?.path;
        destination.replaceChildren(new Option(path || '', path ? id : ''));
        choose.textContent = '所在文件夹 · ' + (path || '请选择文件夹');
        editor.querySelector('[type=submit]').disabled = !path;
    }

    function setupDestination(mode, item, parentId) {
        choose.hidden = mode === 'rename';
        selectFolder(item.parentId || parentId);
    }

    function locate(item) {
        navigate(nodes.get(item.parentId), item.id);
    }

    const matches = element('select');
    matches.setAttribute('aria-label', '选择已有书签');
    $('#duplicate [role=status]').after(matches);
    const describe = item => folders.get(item.parentId).path + ' · ' + (item.title || item.url);
    function updateDuplicate(mode, item, enabled) {
        const submit = editor.querySelector('[type=submit]');
        submit.textContent = '保存';
        $('#duplicate').hidden = true;
        if (!enabled || (mode !== 'add' && mode !== 'edit')) return;
        const group = byUrl.get(webKey($('#address').value.trim()));
        const others = group?.filter(entry => entry.id !== item.id);
        if (!others?.length) return;
        matches.replaceChildren(...others.map(entry => new Option(describe(entry), entry.id)));
        matches.hidden = others.length === 1;
        $('#duplicate [role=status]').textContent = matches.hidden
            ? '已收藏在 ' + describe(others[0]) : '已在其他位置收藏 ' + others.length + ' 次';
        $('#locateExisting').onclick = () => {
            editor.close();
            locate(nodes.get(matches.value));
        };
        $('#editExisting').onclick = () => {
            editor.close();
            edit('edit', nodes.get(matches.value));
        };
        $('#duplicate').hidden = false;
        submit.textContent = mode === 'add' ? '再次收藏' : '继续保存';
    }

    const { dialog, list, footer } = makeDialog('duplicateManager', '重复书签');
    const hint = element('div', '', 'organizer-hint');
    list.before(hint);
    const selected = new Set();
    const remove = button('删除所选', async () => {
        const items = [...selected];
        dialog.close();
        await removeDuplicates(items);
    }, 'danger');
    footer.append(remove);
    dialog.onclose = () => {
        selected.clear();
        list.replaceChildren();
    };

    function showDuplicates() {
        const groups = [...byUrl].filter(([, items]) => items.length > 1);
        const results = document.createDocumentFragment();
        selected.clear();
        remove.disabled = true;
        remove.textContent = '删除所选';
        hint.textContent = groups.length ? '共 ' + groups.length + ' 组。勾选要删除的书签，每组至少保留一份。'
            : '没有发现网址相同的网页书签。';
        for (const [url, items] of groups) {
            const group = element('section');
            group.append(element('strong', url));
            const boxes = [];
            for (const item of items) {
                const row = element('div');
                const label = element('label');
                const box = element('input');
                box.type = 'checkbox';
                boxes.push(box);
                box.onchange = () => {
                    if (box.checked) selected.add(item);
                    else selected.delete(item);
                    const last = boxes.filter(entry => !entry.checked).length === 1;
                    for (const entry of boxes) entry.disabled = last && !entry.checked;
                    remove.disabled = !selected.size;
                    remove.textContent = selected.size ? '删除所选（' + selected.size + '）' : '删除所选';
                };
                label.append(box, element('span', describe(item)));
                row.append(label, button('定位', () => {
                    dialog.close();
                    locate(item);
                }));
                group.append(row);
            }
            results.append(group);
        }
        list.replaceChildren(results);
        list.scrollTop = 0;
        dialog.showModal();
    }

    return { reindex, updateDuplicate, setupDestination, pickFolder, showDuplicates, remember };
}
