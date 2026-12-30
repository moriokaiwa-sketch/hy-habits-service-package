const MAX_DATA_URL_BYTES = 400_000; // 約 400KB（Firestore 1 MiB 上限に対する安全マージン）
const INITIAL_MAX_EDGE = 1000;
const FALLBACK_MAX_EDGE = 800;
const QUALITY_STEPS = [0.78, 0.65, 0.50, 0.38];

let cachedPreferredMime: 'image/webp' | 'image/jpeg' | null = null;

/**
 * ブラウザの Canvas が image/webp エンコードに対応しているか判定する。
 * 非対応環境（一部旧ブラウザ等）は image/jpeg に自動フォールバックする。
 */
const getPreferredMimeType = (): 'image/webp' | 'image/jpeg' => {
  if (cachedPreferredMime) return cachedPreferredMime;
  try {
    const testCanvas = document.createElement('canvas');
    testCanvas.width = 1;
    testCanvas.height = 1;
    const dataUrl = testCanvas.toDataURL('image/webp', 0.8);
    cachedPreferredMime = dataUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
  } catch {
    cachedPreferredMime = 'image/jpeg';
  }
  return cachedPreferredMime;
};

const loadImageFromFile = (file: File): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`画像を読み込めませんでした: ${file.name}`));
    };
    img.src = objectUrl;
  });
};

const renderResizedCanvas = (img: HTMLImageElement, maxEdge: number): HTMLCanvasElement => {
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  if (!srcWidth || !srcHeight) {
    throw new Error('画像のサイズが不正です。');
  }

  let targetWidth = srcWidth;
  let targetHeight = srcHeight;

  if (Math.max(srcWidth, srcHeight) > maxEdge) {
    if (srcWidth >= srcHeight) {
      targetWidth = maxEdge;
      targetHeight = Math.max(1, Math.round((srcHeight * maxEdge) / srcWidth));
    } else {
      targetHeight = maxEdge;
      targetWidth = Math.max(1, Math.round((srcWidth * maxEdge) / srcHeight));
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas コンテキストを初期化できませんでした。');
  }

  // 透過 PNG 等を JPEG フォールバックした際に黒背景にならないよう白で塗りつぶす
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  return canvas;
};

const estimateUtf8ByteLength = (str: string): number => {
  // Data URL は ASCII 文字のみで構成されるため length === UTF-8 バイト数だが、念のため TextEncoder 相当の計算を行う
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length;
};

const tryCompressCanvas = (
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg'
): string | null => {
  for (const quality of QUALITY_STEPS) {
    const dataUrl = canvas.toDataURL(mimeType, quality);
    if (estimateUtf8ByteLength(dataUrl) <= MAX_DATA_URL_BYTES) {
      return dataUrl;
    }
  }
  return null;
};

/**
 * 画像ファイルを Canvas API でリサイズ・圧縮し、400KB 以下の Data URL へ変換する。
 * - 長辺最大 1000px にアスペクト比維持で縮小
 * - image/webp（非対応環境は image/jpeg）で品質 0.78 -> 0.65 -> 0.50 -> 0.38 と段階圧縮
 * - それでも 400,000 bytes を超える場合は長辺 800px に再縮小して再圧縮
 * - 上限内に収まらない異常ファイルはエラーを返し Firestore 書き込みをブロック
 */
export const compressImageToDataUrl = async (file: File): Promise<string> => {
  if (!file.type.startsWith('image/')) {
    throw new Error(`画像ファイルではありません: ${file.name}`);
  }

  const img = await loadImageFromFile(file);
  const mimeType = getPreferredMimeType();

  // 1st pass: 長辺最大 1000px
  const canvas1000 = renderResizedCanvas(img, INITIAL_MAX_EDGE);
  const result1000 = tryCompressCanvas(canvas1000, mimeType);
  if (result1000) {
    return result1000;
  }

  // 2nd pass: 400KB を超える場合のみ長辺 800px に再縮小
  const canvas800 = renderResizedCanvas(img, FALLBACK_MAX_EDGE);
  const result800 = tryCompressCanvas(canvas800, mimeType);
  if (result800) {
    return result800;
  }

  // WebP で収まらなかった環境向けに JPEG 0.38 も最終チェック
  if (mimeType === 'image/webp') {
    const jpegFallback = tryCompressCanvas(canvas800, 'image/jpeg');
    if (jpegFallback) {
      return jpegFallback;
    }
  }

  throw new Error(
    `画像サイズを上限（約400KB）以下に圧縮できませんでした: ${file.name}`
  );
};
