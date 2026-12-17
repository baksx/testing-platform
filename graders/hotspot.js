function isPointInPolygon(x, y, poly) {
    if (!Array.isArray(poly) || poly.length < 3) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = Number(poly[i]?.x);
        const yi = Number(poly[i]?.y);
        const xj = Number(poly[j]?.x);
        const yj = Number(poly[j]?.y);
        if ([xi, yi, xj, yj].some(Number.isNaN)) continue;

        const intersect =
            yi > y !== yj > y &&
            x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

module.exports = function gradeHotspot(question, userAnswer) {
    const maxPoints = Number(question.points) || 0;
    const area = question.correct_answer || {};

    if (!userAnswer || typeof userAnswer !== 'object') {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const x = Number(userAnswer.x);
    const y = Number(userAnswer.y);
    if (Number.isNaN(x) || Number.isNaN(y)) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    let isInside = false;

    if (area.shape === 'polygon') {
        isInside = isPointInPolygon(x, y, area.points);
    } else if (area.shape === 'circle') {
        const cx = Number(area.cx);
        const cy = Number(area.cy);
        const rx = Number(area.rx ?? area.r);
        const ry = Number(area.ry ?? area.r);

        if (![cx, cy, rx, ry].some(Number.isNaN) && rx > 0 && ry > 0) {
            const normX = (x - cx) / rx;
            const normY = (y - cy) / ry;
            isInside = (normX * normX + normY * normY) <= 1;
        }
    } else {
        // Прямокутна область у відсотках (0..100)
        const left = Number(area.x);
        const top = Number(area.y);
        const right = left + Number(area.width);
        const bottom = top + Number(area.height);

        if (![left, top, right, bottom].some(Number.isNaN)) {
            isInside = x >= left && x <= right && y >= top && y <= bottom;
        }
    }

    return {
        isCorrect: isInside,
        awardedPoints: isInside ? maxPoints : 0
    };
};