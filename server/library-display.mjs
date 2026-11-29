import { promises as fs } from 'node:fs';
import path from 'node:path';

export const IMAGE_TYPES = new Map([['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.png','image/png'],['.webp','image/webp']]);
export const yearPattern = /(?<!\d)((?:19|20)\d{2})(?!\d)/;
const qualitySuffix = /(?:[\s._（(\[·-]+|(?<=[)）])|^)(?:(?:4k|8k|(?:bd)?\d{3,4}p|hd\d{3,4}|blu[ .-]?ray|remux|web[ .-]?dl|hdr)(?![a-z0-9])|(?:内封|外挂|中英)(?:中英|字幕|双字))/i;
export const isVersionLabel = (name) => /^(?:[48]k|(?:bd)?\d{3,4}p|外挂字幕版|原盘|蓝光版|导演剪辑版)/i.test(name);
export const seasonName = (name) => /^(?:\d{1,2}[\s._-]+)?(第[一二三四五六七八九十百\d]+季|(?:season[ _-]*\d+|s\d{1,2})(?![a-z0-9]))/i.exec(name)?.[1];
export const isCollectionName = (name) => Boolean(seasonName(name) || /系列|合集|\d+\s*部|\d+\s*季|\bcollection\b/i.test(name));

const clean = (name) => name.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu,'').trim();
export function folderTitle(name) {
  const season = seasonName(name);
  if (season) return season;
  const plain = name.split(qualitySuffix,1)[0] || name;
  return clean(plain.replace(/\s*(?:系列|合集)(?:[\s\d~–—-]*(?:部|季|合集)?)?\s*$/u,'')
    .replace(/\s*[（(]\s*\d+\s*部\s*[)）]$|\s*\d+\s*[-–—~]\s*\d+\s*季$/u,'')) || name;
}

function readableTitle(stem) {
  const name = stem.split(qualitySuffix,1)[0].replace(/^\d{1,2}[._\s-]+(?=\p{Letter})/u,'');
  const year = yearPattern.exec(name);
  const title = year && year.index > 0 ? name.slice(0,year.index) : name;
  return clean(title.replace(/[\s.(_（\[-]+$/,'').replace(/\.(?=\p{Letter})/gu,' ')) || stem;
}

function field(xml, tag) {
  return new RegExp(`<${tag}>\\s*([^<]{1,250})\\s*</${tag}>`,'i').exec(xml)?.[1].trim()
    .replace(/&(amp|lt|gt|quot|apos);/g,(_,entity)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[entity]);
}

export async function describeFile(item, names, onlyVideo, withinRoot) {
  const stem = path.parse(item.name).name, folder = path.posix.basename(item.directory);
  const lookup = (name) => names.get(name.toLowerCase());
  const fileInFolder = (name) => path.join(path.dirname(item.absolute),name);
  const nfo = lookup(`${stem}.nfo`) || (onlyVideo && lookup('movie.nfo'));
  let title, year;
  if (nfo) {
    try {
      const actual = await fs.realpath(fileInFolder(nfo));
      if (withinRoot(actual) && (await fs.stat(actual)).size <= 256 * 1024) {
        const xml = await fs.readFile(actual,'utf8');
        title = field(xml,'title');
        year = yearPattern.exec(field(xml,'year') || '')?.[1];
      }
    } catch { /* A missing sidecar should not hide the video. */ }
  }
  const season = seasonName(folder);
  const pickArt = (keys) => [...IMAGE_TYPES.keys()].map((ext) => keys.map((k) => lookup(`${k}${ext}`)).find(Boolean)).find(Boolean);
  const poster = pickArt([`${stem}-poster`]) || ((onlyVideo || Boolean(season)) && pickArt(['poster', 'folder'])) || null;
  const banner = pickArt([`${stem}-backdrop`, `${stem}-background`, `${stem}-fanart`, `${stem}-banner`, `${stem}-thumb`])
    || ((onlyVideo || Boolean(season)) && pickArt(['backdrop', 'background', 'fanart', 'banner', 'thumb']))
    || null;
  const episode = season && /^(\d{1,3})$/.exec(stem)?.[1];
  const titledFolder = onlyVideo && folder && !isCollectionName(folder) && !isVersionLabel(folder);
  const titleSource = titledFolder ? folderTitle(folder) : stem;
  return {
    displayTitle:title || (episode ? `第 ${Number(episode)} 集` : readableTitle(titleSource)),
    year:year || (episode ? yearPattern.exec(folder)?.[1] || null : yearPattern.exec(titleSource)?.[1] || yearPattern.exec(stem)?.[1] || null),
    poster:poster ? fileInFolder(poster) : null,
    banner:banner ? fileInFolder(banner) : null,
  };
}
