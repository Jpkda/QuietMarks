import { place } from './view.js';

export function placeFlyout(panel, anchor, parentPanel) {
    const rect = anchor.getBoundingClientRect();
    const left = rect.left - 6;
    const right = innerWidth - rect.right - 6;
    const width = panel.offsetWidth;
    const preferLeft = parentPanel?.dataset.side === 'left';
    const useLeft = Math.min(left, right) >= width ? preferLeft :
        right < width && left > right;
    const space = useLeft ? left : right;
    panel.dataset.side = useLeft ? 'left' : 'right';

    // 两侧都放不下多列时，优先增加行数，让子菜单纵向滚动。
    if (space < width && panel.firstElementChild) {
        const first = panel.firstElementChild;
        const style = getComputedStyle(first);
        const column = first.offsetWidth + parseFloat(style.marginLeft) + parseFloat(style.marginRight);
        const columns = Math.max(1, Math.floor((space - 12) / column));
        const rows = Math.ceil(panel.childElementCount / columns);
        panel.style.gridTemplateRows = `repeat(${rows},max-content)`;
    }
    place(panel, useLeft ? rect.left + 3 - panel.offsetWidth : rect.right - 3, rect.top - 6);
}

let previousPoint;
let recentPoint;

function trackPointer(event) {
    if (!recentPoint || event.timeStamp - recentPoint.time >= 40) {
        previousPoint = recentPoint;
        recentPoint = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    }
}

export function hoverDelay(event, openPanel, baseDelay) {
    if (!openPanel || !recentPoint) return baseDelay;
    const point = previousPoint && event.timeStamp - previousPoint.time <= 160 ? previousPoint : recentPoint;
    if (event.timeStamp - point.time > 160) return baseDelay;
    const rect = openPanel.getBoundingClientRect();
    const edge = openPanel.dataset.side === 'left' ? rect.right : rect.left;
    const dx = event.clientX - point.x;
    const remaining = edge - event.clientX;
    if (Math.abs(dx) < 2 || dx * remaining <= 0) return baseDelay;
    // 沿当前方向移动能进入子菜单时，给斜向穿过相邻行的鼠标留出时间。
    const projectedY = event.clientY + (event.clientY - point.y) * remaining / dx;
    return projectedY >= rect.top - 16 && projectedY <= rect.bottom + 16
        ? Math.max(480, baseDelay) : baseDelay;
}

function edgeDirection(position, start, end) {
    const margin = Math.min(32, (end - start) / 4);
    return position < start + margin ? -1 : position > end - margin ? 1 : 0;
}

export function installScrolling(viewport, { enabled, turnPage, dragging }) {
    document.addEventListener('mousemove', trackPointer);
    const paged = panel => panel === viewport && document.documentElement.classList.contains('native');
    let lastWheel;
    let distance = 0;
    let lastPageTime = -Infinity;
    document.addEventListener('wheel', event => {
        if (!enabled() || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
        const panel = event.target.closest('.fly, #viewport');
        if (!panel || event.target.closest('select')) return;
        const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
        const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? panel.clientWidth : 1;
        if (paged(panel)) {
            const delta = (horizontal ? event.deltaX : event.deltaY) * unit;
            if (!delta) return;
            event.preventDefault();
            // 对连续的触控板增量限速，反向或下一次滚动可以立即翻页。
            if (!lastWheel || event.timeStamp - lastWheel.time > 120 || lastWheel.delta * delta < 0) {
                distance = 0;
                lastPageTime = -Infinity;
            }
            lastWheel = { time: event.timeStamp, delta };
            if (event.timeStamp - lastPageTime < 250) return;
            distance += delta;
            if (Math.abs(distance) >= 40) {
                turnPage(Math.sign(distance));
                lastPageTime = event.timeStamp;
                distance = 0;
            }
        } else if (!horizontal && !event.shiftKey && panel.scrollWidth > panel.clientWidth &&
                (panel === viewport || panel.scrollHeight <= panel.clientHeight + 1)) {
            event.preventDefault();
            panel.scrollLeft += event.deltaY * unit;
        }
    }, { passive: false });

    let timer;
    let edge;
    function stop() {
        clearInterval(timer);
        timer = edge = null;
    }
    function scroll() {
        if (!dragging() || !edge.panel.isConnected || performance.now() - edge.seen > 500) return stop();
        if (paged(edge.panel)) {
            if (performance.now() - edge.start >= 550) {
                turnPage(edge.x);
                edge.start = performance.now();
            }
        } else {
            edge.panel.scrollBy(edge.x * 16, edge.y * 12);
        }
    }
    document.addEventListener('dragover', event => {
        if (!dragging()) return;
        const panel = event.target.closest('.fly, #viewport');
        if (!panel) return stop();
        const rect = panel.getBoundingClientRect();
        const x = edgeDirection(event.clientX, rect.left, rect.right);
        const y = paged(panel) ? 0 : edgeDirection(event.clientY, rect.top, rect.bottom);
        if (!x && !y) return stop();
        const now = performance.now();
        if (panel !== edge?.panel || edge.x !== x || edge.y !== y) {
            edge = { panel, x, y, start: now };
        }
        edge.seen = now;
        if (!timer) timer = setInterval(scroll, 40);
    });
    document.addEventListener('dragleave', event => { if (!event.relatedTarget) stop(); });
    document.addEventListener('drop', stop);
    document.addEventListener('dragend', stop);
}
