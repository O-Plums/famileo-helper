/** Famileo photomontage templates (from their web editor). Max 4 photos. */

export const CANVAS = {
  portrait: { width: 918, height: 1322 },
  landscape: { width: 1751, height: 926 },
};

export const MIN_MONTAGE_PHOTOS = 2;
export const MAX_MONTAGE_PHOTOS = 4;

/** Gap is always derived from portrait height (Famileo uses B3=1322). */
const GAP_RATIO = 0.006;

export const MONTAGE_TEMPLATES = [
  {
    id: "photoMontageTemplateTwoImagesPortrait5050",
    orientation: "portrait",
    photoCount: 2,
    icon: "p5050",
    layoutKey: "2",
    matrix: [[1], [2]],
  },
  {
    id: "photoMontageTemplateTwoImagesLandscape5050",
    orientation: "landscape",
    photoCount: 2,
    icon: "l5050",
    layoutKey: "2",
    matrix: [[1, 2]],
  },
  {
    id: "photoMontageTemplateTwoImagesPortrait3366",
    orientation: "portrait",
    photoCount: 2,
    icon: "p3366",
    layoutKey: "[R:1/3],[R:2/3]",
    matrix: [[1], [2], [2]],
  },
  {
    id: "photoMontageTemplateTwoImagesLandscape6633",
    orientation: "landscape",
    photoCount: 2,
    icon: "l6633",
    layoutKey: "[R:2/3],[R:1/3]",
    matrix: [[1, 1, 2]],
  },
  {
    id: "photoMontageTemplateThreeImagesPortrait252550",
    orientation: "portrait",
    photoCount: 3,
    icon: "p252550",
    layoutKey: "2,1",
    matrix: [
      [1, 2],
      [3, 3],
    ],
  },
  {
    id: "photoMontageTemplateThreeImagesLandscape252550",
    orientation: "landscape",
    photoCount: 3,
    icon: "l252550",
    layoutKey: "2,1",
    matrix: [
      [1, 3],
      [2, 3],
    ],
  },
  {
    id: "photoMontageTemplateThreeImagesPortrait333333",
    orientation: "portrait",
    photoCount: 3,
    icon: "p333",
    layoutKey: "3",
    matrix: [[1], [2], [3]],
  },
  {
    id: "photoMontageTemplateThreeImagesLandscape333333",
    orientation: "landscape",
    photoCount: 3,
    icon: "l333",
    layoutKey: "3",
    matrix: [[1, 2, 3]],
  },
  {
    id: "photoMontageTemplateFourImagesPortrait25252525",
    orientation: "portrait",
    photoCount: 4,
    icon: "p2222",
    layoutKey: "2,2",
    matrix: [
      [1, 2],
      [3, 4],
    ],
  },
  {
    id: "photoMontageTemplateFourImagesPortrait33331616",
    orientation: "portrait",
    photoCount: 4,
    icon: "p3316",
    layoutKey: "1,1,2",
    matrix: [
      [1, 1],
      [2, 2],
      [3, 4],
    ],
  },
  {
    id: "photoMontageTemplateFourImagesLandscape33161633",
    orientation: "landscape",
    photoCount: 4,
    icon: "l3316",
    layoutKey: "1,2,1",
    matrix: [
      [1, 2, 4],
      [1, 3, 4],
    ],
  },
];

const BY_ID = new Map(MONTAGE_TEMPLATES.map((template) => [template.id, template]));

export function montageGap() {
  return Math.ceil(CANVAS.portrait.height * GAP_RATIO);
}

export function templatesForCount(photoCount) {
  return MONTAGE_TEMPLATES.filter((template) => template.photoCount === photoCount);
}

export function getMontageTemplate(id) {
  return BY_ID.get(id) ?? null;
}

export function normalizeMontageTemplate(value, photoCount) {
  const match = getMontageTemplate(value);
  if (match && match.photoCount === photoCount) {
    return match;
  }
  return templatesForCount(photoCount)[0] ?? null;
}

export function parseExtraIds(value, primaryId) {
  const raw = Array.isArray(value) ? value : value == null || value === "" ? [] : [value];
  const unique = [];
  for (const entry of raw) {
    const id = Number(entry);
    if (!Number.isInteger(id) || id <= 0 || id === primaryId || unique.includes(id)) {
      continue;
    }
    unique.push(id);
  }
  return unique.slice(0, MAX_MONTAGE_PHOTOS - 1);
}

export function getMontagePlan(template) {
  const canvas = CANVAS[template.orientation] ?? CANVAS.portrait;
  const gap = montageGap();
  const rows = template.matrix.length;
  const cols = template.matrix[0].length;
  const cellWidth = Math.ceil((canvas.width - gap * (cols - 1)) / cols);
  const cellHeight = Math.ceil((canvas.height - gap * (rows - 1)) / rows);
  const slotIds = [...new Set(template.matrix.flat())].sort((left, right) => left - right);

  const slots = slotIds.map((slotId) => {
    let minRow = rows;
    let maxRow = -1;
    let minCol = cols;
    let maxCol = -1;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if (template.matrix[row][col] === slotId) {
          minRow = Math.min(minRow, row);
          maxRow = Math.max(maxRow, row);
          minCol = Math.min(minCol, col);
          maxCol = Math.max(maxCol, col);
        }
      }
    }
    const spanCols = maxCol - minCol + 1;
    const spanRows = maxRow - minRow + 1;
    return {
      index: slotId,
      left: minCol * (cellWidth + gap),
      top: minRow * (cellHeight + gap),
      width: cellWidth * spanCols + gap * (spanCols - 1),
      height: cellHeight * spanRows + gap * (spanRows - 1),
    };
  });

  return {
    width: cellWidth * cols + gap * (cols - 1),
    height: cellHeight * rows + gap * (rows - 1),
    gap,
    slots,
  };
}
