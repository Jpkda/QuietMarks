// 账号和本机可能各有一组顶层目录，不能只按固定 ID 或名称选择。
export function initialFolder(roots) {
    const populated = roots.filter(folder => folder.children?.length);
    const bar = folder => folder.folderType === 'bookmarks-bar' || folder.id === '1';
    const other = folder => folder.folderType === 'other' || folder.id === '2';
    return populated.find(bar) || populated.find(other) || populated[0] || roots.find(bar) || roots[0];
}

export const rowHeight = (compact, fontSize = 14) =>
    Math.max(26, Math.ceil(fontSize * 1.25) + 4) + (compact ? 0 : 4);

function fitColumns(width, preferred, minimum) {
    // 列宽是目标值。能多排一列时最多压缩两成，剩余宽度均分，避免最后一列被裁切。
    const limit = preferred ? Math.max(36, preferred * 0.8) : minimum;
    const columns = Math.max(1, Math.min(Math.floor(width / limit), Math.ceil(width / (preferred || minimum))));
    return { columns, column: Math.floor(width * 64 / columns) / 64 };
}

function fitRows(space, row) {
    // 接近多排一行时允许收紧行距，每行最多减少 2px。
    return Math.max(1, Math.min(Math.round(space / row), Math.floor(space / (row - 2))));
}

// 旧版按可用列数均摊书签，会让末页和小目录提前换列。
// function spreadRows(cells, columns, fullRows) {
//     if (cells > (columns - 1) * fullRows) return fullRows;
//     return Math.min(fullRows, Math.max(2, Math.ceil(cells / columns)));
// }

export function nativePageSize(count, width, height, row, fixedWidth, start = 0) {
    const fit = fitColumns(width, fixedWidth, 120);
    // 每页首格留给目录。末页沿用相同的列高，先向下排满，再向右换列。
    const rows = Math.max(2, fitRows(height, row));
    const capacity = fit.columns * rows - 1;
    const pages = Math.max(1, Math.ceil(count / capacity));
    const page = Math.min(pages - 1, Math.max(0, Math.floor(start / capacity)));
    const cells = Math.min(count - page * capacity, capacity) + 1;
    const used = Math.ceil(cells / rows);
    const column = Math.min(fixedWidth ? fit.column * 1.25 : width, Math.floor(width * 64 / used) / 64);
    return { column, tallest: height, capacity, rows, page, pages };
}

export function panelSize(count, width, height, row, fixedHeader = 0, fixedWidth = 0) {
    const padding = fixedHeader ? 20 : 22;
    const available = Math.max(1, width - padding);
    const fit = fitColumns(available, fixedWidth, 160);
    const header = fixedHeader || (width <= 522 ? 99 : 55);
    const capacity = scroll => {
        const space = Math.max(row, height - header - padding - scroll);
        const rows = Math.min(count + 1, fitRows(space, row));
        const rowSize = Math.min(row, Math.floor(space * 64 / rows) / 64);
        return { columns: Math.ceil((count + 1) / rows), rows, rowSize };
    };
    const initial = capacity(0);
    const scroll = initial.columns > fit.columns ? 16 : 0;
    const { columns, rows, rowSize } = scroll ? capacity(scroll) : initial;
    let column = columns >= fit.columns ? fit.column :
        fixedWidth || Math.min(270, Math.floor(available / columns));
    let panelWidth = Math.min(width, Math.max(360, Math.ceil(columns * column + padding)));
    if (!fixedHeader && panelWidth <= 522 && header === 55) {
        const compact = panelSize(count, 522, height, row, 0, fixedWidth);
        if (compact.width < 522) return compact;
        panelWidth = 523;
    }
    if (columns < fit.columns) {
        const space = Math.max(1, (fixedHeader ? width : panelWidth) - padding);
        column = Math.min(fixedWidth ? fit.column * 1.25 : space, Math.floor(space * 64 / columns) / 64);
    }
    const tallest = rows * rowSize;
    return {
        width: panelWidth,
        height: Math.min(height, Math.ceil(header + padding + tallest + scroll)),
        column, tallest, rows, rowSize,
    };
}
