// 账号和本机可能各有一组顶层目录，不能只按固定 ID 或名称选择。
export function initialFolder(roots) {
    const populated = roots.filter(folder => folder.children?.length);
    const bar = folder => folder.folderType === 'bookmarks-bar' || folder.id === '1';
    const other = folder => folder.folderType === 'other' || folder.id === '2';
    return populated.find(bar) || populated.find(other) || populated[0] || roots.find(bar) || roots[0];
}

export const rowHeight = (compact, fontSize = 14) => Math.max(26, Math.ceil(fontSize * 1.25) + 4) + (compact ? 0 : 4);

export function panelSize(count, width, height, row, fixedHeader = 0, fixedWidth = 0) {
    // 预留两行工具栏，避免换列后工具栏变为单行又触发反向换列。
    const available = width - 22;
    const capacity = scroll => {
        const space = height - (fixedHeader || 99) - 23 - scroll;
        const first = Math.max(1, Math.floor((space - 30) / row));
        const rest = Math.max(1, Math.floor(space / row));
        const remaining = Math.max(0, count - first);
        return {
            columns: 1 + Math.ceil(remaining / rest),
            tallest: Math.max(30 + Math.min(count, first) * row, Math.min(remaining, rest) * row),
        };
    };
    const initial = capacity(0);
    const scroll = initial.columns * (fixedWidth || 160) > available ? 20 : 0;
    const { columns, tallest } = scroll ? capacity(scroll) : initial;
    const column = fixedWidth || Math.max(160, Math.min(270, Math.floor(available / columns)));
    const panelWidth = Math.min(width, Math.max(360, columns * column + 22));
    const header = fixedHeader || (panelWidth <= 522 ? 99 : 55);
    return {
        width: panelWidth,
        height: Math.min(height, header + 24 + tallest + scroll),
        column, tallest,
    };
}
