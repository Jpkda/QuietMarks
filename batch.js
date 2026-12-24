import { $, button, notify } from './view.js';

const isWeb = item => /^https?:\/\//i.test(item.url);

function ask(message, label, style) {
    const dialog = document.createElement('dialog');
    dialog.className = 'batch-confirm';
    dialog.setAttribute('aria-label', message);
    const actions = document.createElement('div');
    actions.className = 'buttons';
    actions.append(button('取消', () => dialog.close()), button(label, () => dialog.close('yes'), style));
    dialog.append(message, actions);
    document.body.append(dialog);
    return new Promise(resolve => {
        dialog.onclose = () => {
            dialog.remove();
            resolve(dialog.returnValue === 'yes');
        };
        dialog.showModal();
    });
}

// 以确认之后的树为准。不能使用逐条删除时 Chrome 返回的索引，前面的删除会让后续索引前移。
function snapshot(tree) {
    const links = new Map();
    const counts = new Map();
    function visit(item) {
        if (item.children) return item.children.forEach(visit);
        if (!isWeb(item)) return;
        links.set(item.id, item);
        counts.set(item.url, (counts.get(item.url) || 0) + 1);
    }
    tree.forEach(visit);
    return { links, counts };
}

export function createBatch({ nodes, items, request, runChange, pickFolder, remember, refresh, closeFlies }) {
    const selected = new Set();
    let choices = [];
    let anchor;
    let working = false;
    const bar = document.createElement('div');
    bar.id = 'batchBar';
    bar.hidden = true;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '批量管理网页书签');
    const count = document.createElement('span');
    count.setAttribute('aria-live', 'polite');
    const all = button('全选', () => {
        if (selected.size === choices.length) selected.clear();
        else for (const item of choices) selected.add(item.id);
        anchor = null;
        update();
    });
    all.title = '全选当前目录或搜索结果中的网页书签（含其他页）';
    const controls = [
        button('后台打开', () => execute(open)),
        button('复制网址', () => execute(copy)),
        button('移动', () => execute(move)),
        button('删除', () => execute(remove), 'danger'),
    ];
    bar.append(count, all, ...controls, button('退出', toggle));
    $('header').after(bar);
    $('#multiSelect').setAttribute('aria-pressed', 'false');

    function toggle() {
        if (working) return;
        closeFlies();
        bar.hidden = !bar.hidden;
        $('main').classList.toggle('selecting', !bar.hidden);
        $('#multiSelect').setAttribute('aria-pressed', String(!bar.hidden));
        selected.clear();
        anchor = null;
        refresh();
    }

    function sync() {
        for (const item of choices) {
            if (!selected.has(item.id)) continue;
            const live = nodes.get(item.id);
            if (live?.url !== item.url || live.parentId !== item.parentId || live.title !== item.title) {
                selected.delete(item.id);
            }
        }
        choices = bar.hidden ? [] : items().filter(isWeb);
        const visible = new Set(choices.map(item => item.id));
        for (const id of selected) if (!visible.has(id)) selected.delete(id);
        if (!visible.has(anchor)) anchor = null;
        updateBar();
    }

    function decorate(row, item) {
        if (bar.hidden) return;
        row.disabled = !isWeb(item);
        if (!row.disabled) row.setAttribute('aria-pressed', String(selected.has(item.id)));
    }

    function updateBar() {
        count.textContent = '已选 ' + selected.size;
        all.disabled = working || !choices.length;
        all.textContent = choices.length && selected.size === choices.length ? '取消全选' : '全选';
        for (const control of controls) control.disabled = working || !selected.size;
    }

    function update() {
        updateBar();
        for (const row of document.querySelectorAll('#grid .item[aria-pressed]')) {
            const value = String(selected.has(row.dataset.id));
            if (row.getAttribute('aria-pressed') !== value) row.setAttribute('aria-pressed', value);
        }
    }

    function select(item, event) {
        if (working || !isWeb(item)) return;
        if (event.shiftKey && anchor) {
            const from = choices.findIndex(link => link.id === anchor);
            const to = choices.findIndex(link => link.id === item.id);
            if (from < 0 || to < 0) return;
            for (let i = Math.min(from, to); i <= Math.max(from, to); i++) selected.add(choices[i].id);
        } else {
            if (selected.has(item.id)) selected.delete(item.id);
            else selected.add(item.id);
            anchor = item.id;
            event.currentTarget.setAttribute('aria-pressed', String(selected.has(item.id)));
            updateBar();
            return;
        }
        update();
    }

    async function execute(action) {
        if (working || !selected.size) return;
        working = true;
        updateBar();
        try {
            await action(choices.filter(item => selected.has(item.id)));
        } catch (error) {
            notify(error.message || '批量操作失败');
        } finally {
            working = false;
            updateBar();
        }
    }

    async function open(links) {
        if (links.length > 10 && !await ask('在后台打开 ' + links.length + ' 个网页？', '全部打开', 'primary')) return;
        let failed = 0;
        for (const { id } of links) {
            try {
                await request('open', { id, target: 'background' });
            } catch { failed++; }
        }
        notify(failed ? failed + ' 个网页打开失败' : '已在后台打开 ' + links.length + ' 个网页');
    }

    async function copy(links) {
        try {
            await navigator.clipboard.writeText(links.map(item => item.url).join('\n'));
            notify('已复制 ' + links.length + ' 个网址');
        } catch { notify('无法复制网址，请检查剪贴板权限'); }
    }

    async function move(links) {
        const destination = await pickFolder(links[0].parentId);
        if (!destination) return;
        const moving = links.filter(item => item.parentId !== destination);
        if (!moving.length) return notify('这些书签已在所选文件夹中');
        if (await apply(moving, destination)) await remember(destination);
    }

    async function remove(links, { duplicates = false } = {}) {
        if (!links.length) return false;
        const title = duplicates ? '个重复书签' : '个书签';
        if (!await ask('确定删除选中的 ' + links.length + ' ' + title + '？', '删除', 'danger')) return false;
        return apply(links, null, duplicates);
    }

    async function apply(links, destination, duplicates = false) {
        const changed = [];
        await runChange(async () => {
            const current = snapshot(await request('tree'));
            for (const item of links) {
                const saved = current.links.get(item.id);
                if (!saved || saved.parentId !== item.parentId || saved.url !== item.url ||
                    saved.title !== item.title || saved.unmodifiable) continue;
                if (duplicates && current.counts.get(saved.url) <= 1) continue;
                try {
                    if (destination) {
                        await request('move', { id: saved.id, parentId: destination,
                            expectedUrl: saved.url, expectedParentId: saved.parentId });
                    } else {
                        await request('remove', {
                            id: saved.id, parentId: saved.parentId, expectedUrl: saved.url,
                            expectedTitle: saved.title, duplicates,
                        });
                        current.counts.set(saved.url, current.counts.get(saved.url) - 1);
                    }
                } catch { continue; }
                changed.push(saved);
                current.links.delete(saved.id);
                selected.delete(saved.id);
            }
            const skipped = links.length - changed.length;
            const result = (destination ? '已移动 ' : '已删除 ') + changed.length + ' 个书签';
            notify(result + (skipped ? '，跳过或失败 ' + skipped + ' 个' : ''),
                changed.length ? () => undo(changed, destination) : undefined);
        });
        return changed.length > 0;
    }

    function undo(changed, destination) {
        return runChange(async () => {
            let failed = 0;
            for (const { id, title, url, parentId, index } of changed.sort((a, b) => a.index - b.index)) {
                try {
                    if (destination) {
                        await request('move', { id, parentId, index, expectedUrl: url, expectedParentId: destination });
                    } else {
                        await request('add', { title, url, parentId, index });
                    }
                } catch { failed++; }
            }
            notify(failed ? failed + ' 个书签未能恢复' : '已撤销批量操作');
        });
    }

    return { toggle, active: () => !bar.hidden, select, decorate, sync, remove };
}
