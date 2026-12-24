export function createDrag({ nodes, move, flyout, cancelHover, enabled }) {
    const hint = document.createElement('div');
    hint.id = 'dragHint';
    hint.hidden = true;
    document.body.append(hint);
    let source;
    let target;
    let expandTimer;

    function clearTarget() {
        clearTimeout(expandTimer);
        target?.classList.remove('before', 'after', 'inside', 'drag-blocked');
        target = null;
        hint.hidden = true;
    }

    function reset() {
        clearTarget();
        source = null;
    }

    function destination(row, item, level, y) {
        let mode = 'inside';
        // 目录行中间一半用于移入，两侧各保留四分之一供排序。导航按钮只接受移入。
        if (level !== undefined) {
            const rect = row.getBoundingClientRect();
            const ratio = (y - rect.top) / rect.height;
            if (!item.children || ratio < 0.25 || ratio >= 0.75) mode = ratio < 0.5 ? 'before' : 'after';
        }
        const parent = mode === 'inside' ? item : nodes.get(item.parentId);
        if (!parent?.children || parent.unmodifiable || parent.folderType === 'managed') {
            return { error: '无法移入此目录' };
        }
        if (parent.id === source.id || parent.path.some(folder => folder.id === source.id)) {
            return { error: '不能移入自身或下级目录' };
        }
        if (item.id === source.id) return { error: '请选择其他位置' };
        const index = mode === 'inside' ? parent.children.length : item.index + Number(mode === 'after');
        return { mode, parent, index };
    }

    function bindTarget(row, item, level) {
        row.ondragleave = event => {
            if (target === row && !row.contains(event.relatedTarget)) clearTarget();
        };
        row.ondragover = event => {
            if (!source) return;
            event.preventDefault();
            const { mode, parent, error } = destination(row, item, level, event.clientY);
            event.dataTransfer.dropEffect = error ? 'none' : 'move';
            const marker = error ? 'drag-blocked' : mode;
            if (target === row && row.classList.contains(marker)) return;
            clearTarget();
            target = row;
            row.classList.add(marker);
            hint.hidden = false;
            if (error) {
                hint.textContent = error;
                return;
            }
            const path = [...parent.path, parent].map(folder => folder.title).join(' / ');
            const order = mode === 'inside' ? '' : ' · 放在「' + (item.title || item.url) + '」' +
                (mode === 'before' ? '之前' : '之后');
            hint.textContent = '移至 ' + path + order;
            if (mode === 'inside' && level !== undefined && item.children.length && !row.classList.contains('active')) {
                expandTimer = setTimeout(() => {
                    if (row.isConnected && source) flyout(item, row, level);
                }, 500);
            }
        };
        row.ondrop = event => {
            if (!source) return;
            event.preventDefault();
            const { parent, index } = destination(row, item, level, event.clientY);
            const moving = source;
            reset();
            if (parent && enabled()) move(moving, parent.id, index);
        };
    }

    function bind(row, item, level = 0) {
        row.draggable = enabled() && !!item.path.length && !item.unmodifiable && !item.folderType;
        row.ondragstart = event => {
            if (!row.draggable || !enabled()) return event.preventDefault();
            cancelHover();
            source = item;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-quietmarks', 'move');
        };
        row.ondragend = reset;
        bindTarget(row, item, level);
    }

    return { bind, bindUp: (button, parent) => bindTarget(button, parent), reset, active: () => !!source };
}
