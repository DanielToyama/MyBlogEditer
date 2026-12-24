import path from 'node:path';
import mammoth from 'mammoth';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { assetTarget, saveBuffer, encodeRef } from './images.mjs';
import { HttpError } from './paths.mjs';

const IMG_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/tiff': '.tif',
  'image/x-emf': '.emf',
  'image/x-wmf': '.wmf',
};

// 把 docx / html / txt / md 转成 Markdown；文档里的图片落到文章资源文件夹并改写引用
export async function convertUpload(file, relPostPath, subfolder) {
  const name = file.originalname || 'import.txt';
  const ext = path.extname(name).toLowerCase();
  const { targetAbs, refPrefix } = assetTarget(relPostPath, subfolder);

  let counter = 1;
  const saveImage = async (buf, contentType) => {
    const filename = `img-${counter++}${IMG_EXT[contentType] || '.png'}`;
    const saved = await saveBuffer(targetAbs, filename, buf);
    return `${refPrefix}${encodeRef(saved)}`;
  };

  if (ext === '.docx') {
    const result = await mammoth.convertToMarkdown(
      { buffer: file.buffer },
      {
        styleMap: [
          "p[style-name='Title'] => h1:fresh",
          "p[style-name='Heading 1'] => h1:fresh",
          "p[style-name='Heading 2'] => h2:fresh",
          "p[style-name='Heading 3'] => h3:fresh",
        ],
        convertImage: mammoth.images.imgElement(async (image) => {
          const buf = await image.readAsBuffer();
          return { src: await saveImage(buf, image.contentType) };
        }),
      }
    );
    return {
      markdown: result.value,
      images: extractSavedImages(result.value),
      warnings: result.messages.slice(0, 20).map((m) => m.message),
    };
  }

  if (ext === '.html' || ext === '.htm') {
    const td = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
    });
    td.use(gfm);
    const md = td.turndown(file.buffer.toString('utf8'));
    return { markdown: md, images: [], warnings: [] };
  }

  if (ext === '.md' || ext === '.markdown') {
    return { markdown: file.buffer.toString('utf8'), images: [], warnings: [] };
  }

  if (ext === '.txt') {
    const text = file.buffer.toString('utf8');
    const md = text.split(/\r?\n/).join('\n');
    return { markdown: md, images: [], warnings: [] };
  }

  throw new HttpError(400, `暂不支持 ${ext || '该'} 格式，支持：docx / html / txt / md`);
}

function extractSavedImages(markdown) {
  return [...markdown.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
}
