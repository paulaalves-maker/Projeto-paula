import { ItemPhotoInput, PHOTO_LIMITS } from '../types/inventory';

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Não foi possível ler a imagem "${file.name}".`));
    };
    img.src = objectUrl;
  });
}

function renderCompressedDataUrl(
  img: HTMLImageElement,
  maxDimension: number,
  quality: number,
): { dataUrl: string; width: number; height: number } {
  const naturalW = img.naturalWidth || img.width || 1;
  const naturalH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte ao processamento de imagem.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, width, height };
}

export async function compressImageFile(file: File): Promise<ItemPhotoInput> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error(
      `O arquivo "${file.name}" não é uma foto válida. Utilize JPG, PNG ou WebP.`,
    );
  }

  const img = await loadImageFromFile(file);
  const attempts: Array<[number, number]> = [
    [960, 0.78],
    [960, 0.64],
    [800, 0.56],
    [640, 0.48],
    [480, 0.42],
  ];

  let chosen: { dataUrl: string; width: number; height: number } | null = null;
  for (const [maxDim, quality] of attempts) {
    const candidate = renderCompressedDataUrl(img, maxDim, quality);
    if (
      candidate.dataUrl.length <= PHOTO_LIMITS.maxBytes - 4000 &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(candidate.dataUrl)
    ) {
      chosen = candidate;
      break;
    }
  }

  if (!chosen) {
    throw new Error(
      `A foto "${file.name}" excede o tamanho máximo mesmo após compactação.`,
    );
  }

  const cleanName = (file.name.trim() || 'avaria.jpg').slice(0, PHOTO_LIMITS.maxFilename);

  return {
    dataUrl: chosen.dataUrl,
    nomeArquivo: cleanName,
    tamanhoBytes: chosen.dataUrl.length,
    largura: chosen.width,
    altura: chosen.height,
    legenda: '',
  };
}
