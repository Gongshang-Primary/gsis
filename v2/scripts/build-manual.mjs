// Optional, private owner preview. The normal Worker build never emits this file.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const guide = fileURLToPath(new URL('../public/manual/', import.meta.url));
const read = name => readFile(join(guide,name),'utf8');

export async function inlineManual(modules, images = join(guide,'images')) {
  // Embed each asset once. Chapter data still uses the same stable relative paths.
  const assets = Object.create(null);
  async function gather(items) {
    for (const item of items) {
      for (const image of item.images || []) {
        const match = /^(?:\.\/|\/v2\/manual\/)?images\/([\w.-]+\.(webp|jpe?g))$/i.exec(image.src);
        if (!match) throw Error('Use a local WebP or JPEG manual image.');
        if (assets[image.src]) continue;
        const data = await readFile(join(images,match[1]));
        const webp = match[2].toLowerCase()==='webp';
        const valid = webp
          ? data.toString('ascii',0,4)==='RIFF' && data.toString('ascii',8,12)==='WEBP'
          : data[0]===255 && data[1]===216 && data[2]===255;
        if (!valid) throw Error('Check the image format of '+match[1]);
        assets[image.src]='data:image/'+(webp?'webp':'jpeg')+';base64,'+data.toString('base64');
      }
      await gather(item.chapters || []);
    }
  }
  if (!modules?.length) throw Error('Add chapters before packaging the manual.');
  await gather(modules);
  const [html,css,js] = await Promise.all(['index.html','guide.css','guide.js'].map(read));
  const script = js.replace(/\r\n?/g,'\n').replace(/<\/script/gi,'<\\/script');
  const sha = createHash('sha256').update(script).digest('base64');
  const policy = "default-src 'none'; script-src 'sha256-"+sha+
    "'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'";
  const book = JSON.stringify({modules,assets}).replaceAll('<','\\u003c');
  const page = html
    .replace('<head>',()=>'<head>\n    <meta http-equiv="Content-Security-Policy" content="'+policy+'">')
    .replace('<link rel="stylesheet" href="./guide.css">',()=>'<style>'+css+'</style>')
    .replace('<script type="module" src="./guide.js"></script>',()=>
      '<script type="application/json" id="packed">'+book+'</script>\n    <script type="module">'+script+'</script>')
    .replace(/<a class="workspace"[^>]*>[\s\S]*?<\/a>/,'<span class="workspace">Private copy</span>');
  if (!page.includes('id="packed"') || page.includes('href="./guide.css"') || page.includes('src="./guide.js"'))
    throw Error('Check the manual template before packaging.');
  return page;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const target = process.argv[2] && resolve(process.argv[2]);
  if (!target?.endsWith('.html') || target.startsWith(resolve(guide,'..')+'/'))
    throw Error('Choose a new .html file outside the public assets directory.');
  const {modules} = await import('../public/manual/chapters.js');
  await writeFile(target,await inlineManual(modules,process.argv[3]),{flag:'wx',mode:0o600});
}
