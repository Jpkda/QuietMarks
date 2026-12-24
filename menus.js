import { $, button, notify, place } from './view.js';

function markdownLink(item) {
    const label = (item.title || item.url).replace(/[\\[\]]/g, '\\$&');
    const url = item.url.replace(/[<>\s]/g, encodeURIComponent).replaceAll('(', '%28').replaceAll(')', '%29');
    return '[' + label + '](' + url + ')';
}

export function createMenus({ openItem, edit, change, request, navigate, nodes, current, cancelHover }) {
    const menu = $('#menu');
    const action = (text, run, style) => button(text, () => {
        menu.hidden = true;
        run();
    }, style);

    async function copy(item, text, label, field) {
        try {
            await navigator.clipboard.writeText(text);
            notify(label + '已复制');
        } catch {
            if (!field) return notify('无法访问剪贴板，请检查浏览器权限');
            edit('edit', item);
            $('#problem').textContent = '请手动复制所选' + label;
            $(field).select();
        }
    }

    async function paste(parentId) {
        let url;
        try {
            const text = (await navigator.clipboard.readText()).trim();
            if (/^https?:\/\/\S+$/i.test(text)) url = new URL(text);
        } catch {
            // 网页浮层可能不允许读取剪贴板，保留手动粘贴入口。
        }
        if (url) {
            edit('add', { parentId, title: url.hostname, url: url.href });
        } else {
            edit('add', { parentId });
            $('#problem').textContent = '未读取到有效网址，请手动粘贴 HTTP 或 HTTPS 网址';
            $('#address').focus();
        }
    }

    function blankActions(parentId) {
        menu.append(
            action('添加书签', async () => {
                const page = await request('current').catch(() => ({}));
                edit('add', { ...page, parentId });
            }),
            action('新建文件夹', () => edit('folder', { parentId })),
            action('粘贴网址', () => paste(parentId)),
        );
    }

    function bookmarkActions(item) {
        menu.append(
            action('在当前标签页打开', () => openItem(item, 'current')),
            action('在新标签页打开', () => openItem(item, 'foreground')),
            action('在后台标签页打开', () => openItem(item, 'background')),
            action('在新窗口打开', () => openItem(item, 'window')),
            document.createElement('hr'),
            action('复制网址', () => copy(item, item.url, '网址', '#address')),
            action('复制标题', () => copy(item, item.title || item.url, '标题', item.title ? '#name' : '#address')),
            action('复制 Markdown 链接', () => copy(item, markdownLink(item), 'Markdown 链接')),
            document.createElement('hr'),
            action('编辑书签', () => edit('edit', item)),
            action('移动到…', () => edit('move', item)),
        );
    }

    function removeBookmark(item) {
        const fields = { id: item.id, parentId: item.parentId, expectedUrl: item.url, expectedTitle: item.title };
        return change('remove', fields, '已删除书签', ({ title, url, parentId, index }) =>
            change('add', { title, url, parentId, index }, '已恢复书签'));
    }

    return function showMenu(event, item) {
        event.preventDefault();
        event.stopPropagation();
        cancelHover();
        menu.replaceChildren();
        if (!item) {
            blankActions(event.target.closest('.fly')?.dataset.folderId ?? current().id);
        } else {
            if (item.url) bookmarkActions(item);
            else menu.append(action('打开文件夹', () => navigate(item)), action('重命名', () => edit('rename', item)));
            menu.append(action('定位到所在文件夹', () => navigate(nodes.get(item.parentId), item.id)));
            if (/^https?:/i.test(item.url)) {
                menu.append(document.createElement('hr'), action('删除书签', () => removeBookmark(item), 'danger'));
            }
        }
        menu.hidden = false;
        menu.scrollTop = 0;
        place(menu, event.clientX, event.clientY);
    };
}
